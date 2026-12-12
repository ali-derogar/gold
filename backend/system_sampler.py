"""Collect only the measurements used by the dashboard, with the Python standard library."""

from contextlib import closing
from http.client import HTTPConnection, HTTPException
import json
import logging
import os
from pathlib import Path
import re
import signal
import socket
import sqlite3
import sys
import time
from urllib.parse import urlencode

INTERVAL = 30
RETENTION = 24 * 3600
SAMPLE_STALE_AFTER = 2 * INTERVAL + 10
HISTORY_KEYS = ("cpu", "memory", "disk", "network_rx", "network_tx")
DOCKER_SOCKET = "/var/run/docker.sock"
logger = logging.getLogger("zarrin.monitor")


def _read_cpu(proc):
    with (proc / "stat").open() as source:
        ticks = [int(value) for value in source.readline().split()[1:9]]
    return sum(ticks), sum(ticks[3:5])


def _read_memory(proc):
    memory = {}
    with (proc / "meminfo").open() as source:
        for line in source:
            label, _, value = line.partition(":")
            if label in ("MemTotal", "MemAvailable"):
                memory[label] = int(value.split()[0]) * 1024
            if len(memory) == 2:
                break
    return memory.get("MemTotal"), memory.get("MemAvailable")


def _read_network(proc):
    network = {}
    with (proc / "1/net/dev").open() as source:
        for line in source:
            interface, separator, values = line.partition(":")
            interface = interface.strip()
            if not separator or interface == "lo" or interface.startswith(("veth", "docker", "br-")):
                continue
            values = values.split()
            network[interface] = (int(values[0]), int(values[8]))
    return network


def _read_disk(root):
    info = os.statvfs(root)
    return info.f_blocks * info.f_frsize, info.f_bavail * info.f_frsize


def _available(reader, path):
    try:
        return reader(path)
    except (OSError, ValueError, IndexError):
        return None


def _delta(current, previous):
    if current is None or previous is None or current < previous:
        return None
    return current - previous


def _rate(current, previous, seconds):
    change = _delta(current, previous)
    return change / seconds if change is not None and seconds > 0 else None


def _network_rate(current, previous, index, seconds):
    if previous is None or current is None or seconds <= 0:
        return None
    if not current and not previous:
        return 0
    changes = [
        _delta(values[index], previous[name][index])
        for name, values in current.items()
        if name in previous
    ]
    valid = [value for value in changes if value is not None]
    return sum(valid) / seconds if valid else None


def _capacity(values):
    total, available = values or (None, None)
    used = max(0, total - available) if total and available is not None else None
    return (100 * used / total if used is not None else None), used, total


def host_sample(proc, root, previous, seconds):
    current = {
        "cpu": _available(_read_cpu, proc),
        "network": _available(_read_network, proc),
    }
    cpu = None
    if current["cpu"] and previous.get("cpu"):
        total = _delta(current["cpu"][0], previous["cpu"][0])
        idle = _delta(current["cpu"][1], previous["cpu"][1])
        if total and idle is not None and idle <= total:
            cpu = (total - idle) / total * 100
    memory, memory_used, memory_total = _capacity(_available(_read_memory, proc))
    disk, disk_used, disk_total = _capacity(_available(_read_disk, root))
    return {
        "cpu": cpu, "memory": memory, "disk": disk,
        "memory_used_bytes": memory_used, "memory_total_bytes": memory_total,
        "disk_used_bytes": disk_used, "disk_total_bytes": disk_total,
        "network_rx": _network_rate(current["network"], previous.get("network"), 0, seconds),
        "network_tx": _network_rate(current["network"], previous.get("network"), 1, seconds),
    }, current


class DockerConnection(HTTPConnection):
    def connect(self):
        sock = socket.socket(socket.AF_UNIX)
        try:
            sock.settimeout(self.timeout)
            sock.connect(DOCKER_SOCKET)
        except OSError:
            sock.close()
            raise
        self.sock = sock


def _docker_get(path, timeout=1):
    with closing(DockerConnection("localhost", timeout=timeout)) as conn:
        conn.request("GET", path)
        with conn.getresponse() as response:
            if response.status != 200:
                raise HTTPException(f"Docker returned {response.status}")
            return json.load(response)


def _container_sample(stats, previous, stamp):
    usage = (stats.get("cpu_stats") or {}).get("cpu_usage") or {}
    memory = stats.get("memory_stats") or {}
    memory_cache = memory.get("stats") or {}
    cache = memory_cache.get("total_inactive_file", memory_cache.get("inactive_file", 0))
    networks = stats.get("networks") or {}
    io = (stats.get("blkio_stats") or {}).get("io_service_bytes_recursive")
    current = {
        "time": stamp,
        "cpu": usage.get("total_usage"),
        "network": {name: (counters["rx_bytes"], counters["tx_bytes"]) for name, counters in networks.items()},
        "disk_io": sum(row["value"] for row in io if row["op"].lower() in ("read", "write")) if io is not None else None,
    }
    seconds = stamp - previous.get("time", stamp)
    cpu_rate = _rate(current["cpu"], previous.get("cpu"), seconds)
    return {
        "cpu": cpu_rate / 10_000_000 if cpu_rate is not None else None,  # 100% is one CPU core.
        "memory_bytes": max(0, memory["usage"] - cache) if memory.get("usage") is not None else None,
        "network_rx": _network_rate(current["network"], previous.get("network"), 0, seconds),
        "network_tx": _network_rate(current["network"], previous.get("network"), 1, seconds),
        "disk_io": _rate(current["disk_io"], previous.get("disk_io"), seconds),
    }, current


class Containers:
    def __init__(self, project):
        self.filters = urlencode({"filters": json.dumps({"label": [f"com.docker.compose.project={project}"]})})
        self.version = None
        self.previous = {}

    def sample(self):
        try:
            if self.version is None:
                version = _docker_get("/version")["ApiVersion"]
                if not re.fullmatch(r"1\.\d+", version):
                    raise ValueError("Invalid Docker API version")
                self.version = version
            prefix = f"/v{self.version}"
            containers = _docker_get(f"{prefix}/containers/json?{self.filters}")
        except (OSError, HTTPException, ValueError, KeyError):
            self.version = None
            self.previous = {}
            return [], "unavailable"

        rows, counters = [], {}
        deadline = time.monotonic() + 4
        for container in containers:
            budget = deadline - time.monotonic()
            if budget <= 0:
                break
            # The engine supplies the identifier; never construct a path from a display name.
            container_id = container["Id"]
            if not re.fullmatch(r"[a-f0-9]{64}", container_id):
                continue
            try:
                stats = _docker_get(f"{prefix}/containers/{container_id}/stats?stream=false&one-shot=true", min(budget, 1))
                values, counters[container_id] = _container_sample(stats, self.previous.get(container_id, {}), time.monotonic())
            except (OSError, HTTPException, ValueError, KeyError):
                continue
            name = (container.get("Names") or [container_id[:12]])[0].lstrip("/")
            rows.append({"name": name, **values})
        self.previous = counters
        return rows, "ok" if len(rows) == len(containers) else "partial" if rows else "unavailable"


def initialize_history(db):
    db.executescript("""
        CREATE TABLE IF NOT EXISTS latest (id INTEGER PRIMARY KEY CHECK(id = 1), time INTEGER NOT NULL, payload TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS host (time INTEGER PRIMARY KEY, cpu REAL, memory REAL, disk REAL, network_rx REAL, network_tx REAL);
    """)


def save_sample(db, stamp, host, containers, container_status):
    payload = json.dumps({"host": host, "containers": containers, "container_status": container_status}, separators=(",", ":"))
    with db:
        db.execute("DELETE FROM host WHERE time <= ? OR time > ?", (stamp - RETENTION, stamp))
        if any(host.get(key) is not None for key in HISTORY_KEYS):
            db.execute("INSERT OR REPLACE INTO host VALUES (?, ?, ?, ?, ?, ?)", (stamp, *(host.get(key) for key in HISTORY_KEYS)))
        db.execute("INSERT OR REPLACE INTO latest VALUES (1, ?, ?)", (stamp, payload))


def read_samples(path, query, params=()):
    if not path:
        return []
    uri = Path(path).absolute().as_uri() + "?mode=ro"
    try:
        with closing(sqlite3.connect(uri, uri=True, timeout=0.25)) as db:
            return db.execute(query, params).fetchall()
    except sqlite3.Error:
        return []


def latest_sample(path, timestamp):
    rows = read_samples(
        path, "SELECT time, payload FROM latest WHERE time > ? AND time <= ?",
        (timestamp - RETENTION, timestamp),
    )
    if not rows:
        return None, {}
    stamp, payload = rows[0]
    try:
        sample = json.loads(payload)
    except (TypeError, ValueError):
        return None, {}
    if (
        not isinstance(sample, dict)
        or not isinstance(sample.get("host", {}), dict)
        or not isinstance(sample.get("containers", []), list)
    ):
        return None, {}
    return stamp, sample


def sample_is_current(path, timestamp):
    stamp, sample = latest_sample(path, timestamp)
    host = sample.get("host", {})
    return stamp is not None and timestamp - stamp <= SAMPLE_STALE_AFTER and any(
        host.get(key) is not None for key in HISTORY_KEYS
    )


def collect(path, proc, root, containers):
    counters = {}
    previous_time = time.monotonic()
    with closing(sqlite3.connect(path, timeout=1)) as db:
        initialize_history(db)
        while True:
            tick = time.monotonic()
            host, counters = host_sample(proc, root, counters, tick - previous_time)
            previous_time = tick
            stamp = int(time.time())
            rows, status = containers.sample()
            try:
                save_sample(db, stamp, host, rows, status)
            except sqlite3.Error:
                logger.exception("Could not save dashboard samples")
            time.sleep(max(0, INTERVAL - (time.monotonic() - tick)))


if __name__ == "__main__":
    path = os.environ["MONITOR_DB"]
    if sys.argv[1:] == ["--healthcheck"]:
        raise SystemExit(0 if sample_is_current(path, int(time.time())) else 1)

    def stop(signum, frame):
        raise SystemExit(0)

    signal.signal(signal.SIGTERM, stop)
    os.umask(0o022)
    logging.basicConfig(level=logging.INFO)
    collect(
        path,
        Path("/host-proc"),
        Path("/host-root"),
        Containers(os.environ.get("MONITOR_PROJECT", "zarrin")),
    )
