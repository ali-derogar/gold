"""Operator CLI tests: no real accounts are created by these tests."""
from types import SimpleNamespace
from unittest.mock import Mock

from getpass import GetPassWarning
from pymongo.errors import ServerSelectionTimeoutError
import pytest

import backend.create_admin as command


@pytest.fixture
def create(monkeypatch):
    create = Mock(return_value=True)
    monkeypatch.setattr(command, 'create_admin', create)
    monkeypatch.setattr(command.sys.stdin, 'isatty', lambda: True)
    return create


def inputs(monkeypatch, values):
    values = iter(values)
    monkeypatch.setattr('builtins.input', lambda prompt: next(values))


def test_interactive_creation_uses_entered_credentials_without_reading_env(create, monkeypatch, capsys):
    inputs(monkeypatch, ['09121112222', '  Manager.User  ', ' MANAGER@EXAMPLE.COM '])
    password = 'private-terminal-password-123'
    hidden_input = Mock(side_effect=[password, password])
    monkeypatch.setattr(command, 'getpass', hidden_input)
    monkeypatch.setattr(command, 'get_settings', Mock(side_effect=AssertionError('Interactive credentials must not come from env')))
    assert command.main([]) == 0
    create.assert_called_once_with('09121112222', password, 'manager.user', 'manager@example.com', False)
    assert hidden_input.call_args_list[0].args == ('Password: ',)
    assert hidden_input.call_args_list[1].args == ('Confirm password: ',)
    output = capsys.readouterr()
    assert 'Administrator created.' in output.out
    assert password not in output.out + output.err
    assert (output.out + output.err).isascii()


def test_confirmation_mismatch_never_creates_account(create, monkeypatch, capsys):
    inputs(monkeypatch, ['09121112222', '', ''])
    monkeypatch.setattr(command, 'getpass', Mock(side_effect=['private-password-123', 'different-password-123']))
    assert command.main([]) == 1
    create.assert_not_called()
    output = capsys.readouterr()
    assert 'Passwords do not match.' in output.err
    assert 'private-password-123' not in output.out + output.err
    assert 'different-password-123' not in output.out + output.err


def test_short_password_never_creates_account(create, monkeypatch, capsys):
    inputs(monkeypatch, ['09121112222', '', ''])
    monkeypatch.setattr(command, 'getpass', Mock(return_value='short'))
    assert command.main([]) == 1
    create.assert_not_called()
    assert 'Password must be between 12 and 256 characters.' in capsys.readouterr().err


def test_noninteractive_execution_requires_explicit_env_mode(create, monkeypatch, capsys):
    monkeypatch.setattr(command.sys.stdin, 'isatty', lambda: False)
    monkeypatch.setattr('builtins.input', Mock(side_effect=AssertionError('Do not prompt without a terminal')))
    monkeypatch.setattr(command, 'getpass', Mock(side_effect=AssertionError('Do not read an exposed password')))
    assert command.main([]) == 2
    create.assert_not_called()
    assert '--from-env' in capsys.readouterr().err


def test_explicit_env_mode_is_noninteractive_and_does_not_print_password(create, monkeypatch, capsys):
    monkeypatch.setattr(command.sys.stdin, 'isatty', lambda: False)
    settings = SimpleNamespace(admin_phone='09121112222', admin_password='private-env-password-123', admin_username='env.manager', admin_email='env@example.com')
    monkeypatch.setattr(command, 'get_settings', lambda: settings)
    monkeypatch.setattr('builtins.input', Mock(side_effect=AssertionError('Env mode must not prompt')))
    monkeypatch.setattr(command, 'getpass', Mock(side_effect=AssertionError('Env mode must not prompt')))
    assert command.main(['--from-env']) == 0
    create.assert_called_once_with(settings.admin_phone, settings.admin_password, settings.admin_username, settings.admin_email, False)
    output = capsys.readouterr()
    assert settings.admin_password not in output.out + output.err
    assert (output.out + output.err).isascii()


def test_env_mode_without_admin_credentials_requests_interactive_creation(create, monkeypatch, capsys):
    monkeypatch.setattr(command.sys.stdin, 'isatty', lambda: False)
    monkeypatch.setattr(command, 'get_settings', lambda: SimpleNamespace(admin_phone='',admin_password='',admin_username='',admin_email=''))
    assert command.main(['--from-env']) == 1
    create.assert_not_called()
    assert 'Run without --from-env' in capsys.readouterr().err


def test_existing_admin_is_preserved_and_reported_in_english(create, monkeypatch, capsys):
    create.return_value = False
    inputs(monkeypatch, ['09121112222', '', ''])
    monkeypatch.setattr(command, 'getpass', Mock(return_value='private-password-123'))
    assert command.main([]) == 0
    assert 'No changes were made.' in capsys.readouterr().out


def test_identifier_update_does_not_ask_for_a_password(create, monkeypatch, capsys):
    create.return_value = False
    inputs(monkeypatch, ['09121112222'])
    monkeypatch.setattr(command, 'getpass', Mock(side_effect=AssertionError('Identifier updates must not read or reset a password')))
    assert command.main(['--username', 'manager.user', '--email', 'manager@example.com', '--update-identifiers']) == 0
    create.assert_called_once_with('09121112222', '', 'manager.user', 'manager@example.com', True)
    assert 'The existing password was preserved.' in capsys.readouterr().out


@pytest.mark.parametrize(('username', 'email', 'message'), [('bad@name', '', 'Username must'), ('manager', 'bad-email', 'valid email')])
def test_identifier_validation_errors_are_english(create, monkeypatch, capsys, username, email, message):
    inputs(monkeypatch, ['09121112222', username, email])
    assert command.main([]) == 1
    create.assert_not_called()
    output = capsys.readouterr()
    assert message in output.err and output.err.isascii()


@pytest.mark.parametrize('interruption', [EOFError, KeyboardInterrupt])
def test_cancelled_input_never_creates_account(create, monkeypatch, capsys, interruption):
    monkeypatch.setattr('builtins.input', Mock(side_effect=interruption))
    assert command.main([]) == 130
    create.assert_not_called()
    assert 'Administrator creation cancelled.' in capsys.readouterr().err


def test_cannot_hide_password_fails_without_creating_account(create, monkeypatch, capsys):
    inputs(monkeypatch, ['09121112222', '', ''])
    monkeypatch.setattr(command, 'getpass', Mock(side_effect=GetPassWarning('hidden input unavailable')))
    assert command.main([]) == 1
    create.assert_not_called()
    assert 'cannot hide password input' in capsys.readouterr().err


def test_database_errors_do_not_disclose_connection_details(create, monkeypatch, capsys):
    inputs(monkeypatch, ['09121112222', '', ''])
    monkeypatch.setattr(command, 'getpass', Mock(return_value='private-password-123'))
    create.side_effect = ServerSelectionTimeoutError('sensitive-connection-details')
    assert command.main([]) == 1
    output = capsys.readouterr()
    assert 'Could not access MongoDB.' in output.err
    assert 'sensitive-connection-details' not in output.out + output.err


def test_help_does_not_create_or_load_account_settings(create, monkeypatch, capsys):
    monkeypatch.setattr(command, 'get_settings', Mock(side_effect=AssertionError('Help must not read credentials')))
    with pytest.raises(SystemExit) as exited:
        command.main(['--help'])
    assert exited.value.code == 0
    create.assert_not_called()
    assert '--from-env' in capsys.readouterr().out
