'use client';
import { Confirm, Title } from '@/components/admin-widgets';
import { AdminStatusBadge } from '../status-badge';
import { CategoryArtworkField } from '@/components/category-artwork';
import { useStore } from '@/components/providers';
import { ErrorState, Loading, useLoad } from '@/components/ui';
import { api } from '@/lib/api';
import { fallbackToPlaceholder } from '@/lib/image-fallback';
import { categoryLabel, flattenCategories, money, type Category } from '@/lib/types';
import { ArrowDown, ArrowUp, ChevronDown, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useState, type ReactNode } from 'react';

function sortCategoryTree(nodes: Category[], mode: string): Category[] {
  return [...nodes]
    .sort((a, b) =>
      mode === 'count-desc'
        ? (b.product_count || 0) - (a.product_count || 0) || a.name.localeCompare(b.name)
        : mode === 'name'
          ? a.name.localeCompare(b.name)
          : (a.sort_order || 0) - (b.sort_order || 0) || a.name.localeCompare(b.name),
    )
    .map((node) => ({ ...node, children: sortCategoryTree(node.children || [], mode) }));
}
export function AdminCategories() {
  const load = useLoad<Category[]>('/admin/categories/tree'),
    { toast } = useStore();
  const [edit, setEdit] = useState<Category | null>(null),
    [busy, setBusy] = useState(false),
    [remove, setRemove] = useState<Category | null>(null),
    [error, setError] = useState(''),
    [artworkBusy, setArtworkBusy] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set()),
    [collapsedResults, setCollapsedResults] = useState<Set<string>>(new Set()),
    [query, setQuery] = useState(''),
    [activeFilter, setActiveFilter] = useState(''),
    [productFilter, setProductFilter] = useState(''),
    [sortMode, setSortMode] = useState('manual');
  const categories = useMemo(
      () => sortCategoryTree(load.data || [], sortMode),
      [load.data, sortMode],
    ),
    flat = useMemo(() => flattenCategories(categories), [categories]),
    term = query.trim().toLocaleLowerCase();
  const descendants = (node: Category, ids = new Set<string>()) => {
    ids.add(node.id);
    for (const child of node.children || []) descendants(child, ids);
    return ids;
  };
  const parentOptions = (current: Category | null) => {
    const excluded = current?.id
      ? descendants(flat.find((category) => category.id === current.id) || current)
      : new Set<string>();
    return flat
      .filter((category) => !excluded.has(category.id))
      .map((category) => ({
        id: category.id,
        label: (() => {
          const path = categoryLabel(categories, category.id).split(' / ');
          return `${'　'.repeat(path.length - 1)}${path[path.length - 1]}`;
        })(),
      }));
  };
  function filterNodes(nodes: Category[]): Category[] {
    return nodes.flatMap((node) => {
      const children = filterNodes(node.children || []);
      const matchesText =
        !term ||
        [node.name, node.slug || '', node.description || ''].some((value) =>
          value.toLocaleLowerCase().includes(term),
        );
      const matchesActive =
        !activeFilter ||
        (activeFilter === 'active' && node.is_active !== false) ||
        (activeFilter === 'inactive' && node.is_active === false);
      const matchesProducts =
        !productFilter ||
        (productFilter === 'yes' && (node.product_count || 0) > 0) ||
        (productFilter === 'no' && (node.product_count || 0) === 0);
      const matches = matchesText && matchesActive && matchesProducts;
      if (!matches && !children.length) return [];
      return [
        {
          ...node,
          children:
            matches && term && !activeFilter && !productFilter ? node.children || [] : children,
        },
      ];
    });
  }
  const filtered = filterNodes(categories),
    hasFilters = !!(term || activeFilter || productFilter);
  const visibleCollapsed = hasFilters ? collapsedResults : collapsed;
  const setVisibleCollapsed = hasFilters ? setCollapsedResults : setCollapsed;
  useEffect(() => {
    setCollapsedResults(new Set());
  }, [term, activeFilter, productFilter]);

  const allBranchIds = (nodes: Category[]): string[] =>
    nodes.flatMap((node) => [
      ...(node.children?.length ? [node.id] : []),
      ...allBranchIds(node.children || []),
    ]);
  const open = (category: Category) => {
    setError('');
    setArtworkBusy(false);
    setEdit(category);
  };
  const reorder = async (
    parentId: string | null,
    siblings: Category[],
    index: number,
    delta: number,
  ) => {
    const next = [...siblings],
      target = index + delta;
    if (target < 0 || target >= next.length || busy) return;
    [next[index], next[target]] = [next[target], next[index]];
    setBusy(true);
    try {
      await api('/admin/categories/reorder', {
        method: 'POST',
        body: JSON.stringify({
          parent_id: parentId,
          ordered_ids: next.map((category) => category.id),
        }),
      });
      load.refresh();
      toast('ترتیب دسته‌ها ذخیره شد');
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  const toggleActive = async (category: Category) => {
    if (busy) return;
    setBusy(true);
    try {
      await api('/admin/categories/' + category.id, {
        method: 'PUT',
        body: JSON.stringify({ is_active: category.is_active === false }),
      });
      load.refresh();
      toast(category.is_active === false ? 'دسته فعال شد' : 'دسته غیرفعال شد');
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  const renderNodes = (nodes: Category[], parentId: string | null): ReactNode =>
    nodes.map((category, index) => {
      const children = category.children || [],
        isOpen = !visibleCollapsed.has(category.id);
      return (
        <div className="category-tree-branch" key={category.id}>
          <div className={`category-tree-item ${category.is_active === false ? 'inactive' : ''}`}>
            {children.length ? (
              <button
                type="button"
                className="icon-button category-expand"
                aria-label={
                  isOpen
                    ? 'بستن زیرشاخه‌های ' + category.name
                    : 'بازکردن زیرشاخه‌های ' + category.name
                }
                aria-expanded={isOpen}
                onClick={() =>
                  setVisibleCollapsed((previous) => {
                    const next = new Set(previous);
                    if (next.has(category.id)) next.delete(category.id);
                    else next.add(category.id);
                    return next;
                  })
                }
              >
                <ChevronDown className={isOpen ? '' : 'collapsed'} size={16} />
              </button>
            ) : (
              <span className="category-expand-spacer" />
            )}
            <img src={category.image || '/placeholder.svg'} alt="" onError={fallbackToPlaceholder} />
            <div className="category-tree-copy">
              <div className="category-tree-heading">
                <strong>{category.name}</strong>
                <bdi dir="ltr" className="category-tree-slug">
                  {category.slug}
                </bdi>
                <AdminStatusBadge
                  label={category.is_active === false ? 'غیرفعال' : 'فعال'}
                  tone={category.is_active === false ? 'neutral' : 'success'}
                />
              </div>
              {category.description && (
                <small className="muted category-tree-description">{category.description}</small>
              )}
              <Link
                className="text-link"
                href={'/admin/products?category=' + encodeURIComponent(category.id)}
              >
                {money(category.product_count || 0)} محصول در این شاخه
              </Link>
            </div>
            <div className="category-tree-actions">
              {!hasFilters && sortMode === 'manual' && (
                <>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={'انتقال ' + category.name + ' به بالا'}
                    title="انتقال به بالا"
                    disabled={busy || index === 0}
                    onClick={() => void reorder(parentId, nodes, index, -1)}
                  >
                    <ArrowUp size={15} />
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={'انتقال ' + category.name + ' به پایین'}
                    title="انتقال به پایین"
                    disabled={busy || index === nodes.length - 1}
                    onClick={() => void reorder(parentId, nodes, index, 1)}
                  >
                    <ArrowDown size={15} />
                  </button>
                </>
              )}
              <button
                type="button"
                className="icon-button"
                aria-label={'افزودن زیرشاخه برای ' + category.name}
                title="افزودن زیرشاخه"
                onClick={() =>
                  open({
                    id: '',
                    name: '',
                    image: '',
                    slug: '',
                    description: '',
                    parent_id: category.id,
                    is_active: true,
                  })
                }
              >
                <Plus size={15} />
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label={
                  category.is_active === false
                    ? 'فعال‌کردن ' + category.name
                    : 'غیرفعال‌کردن ' + category.name
                }
                title={category.is_active === false ? 'فعال‌کردن' : 'غیرفعال‌کردن'}
                onClick={() => void toggleActive(category)}
              >
                {category.is_active === false ? 'فعال' : 'غیرفعال'}
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label={'ویرایش ' + category.name}
                onClick={() => open(category)}
              >
                <Pencil size={14} />
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label={'حذف ' + category.name}
                onClick={() => setRemove(category)}
              >
                <Trash2 size={14} />
              </button>
            </div>
          </div>
          {children.length > 0 && isOpen && (
            <div className="category-tree-children">
              {renderNodes(category.children || [], category.id)}
            </div>
          )}
        </div>
      );
    });
  return (
    <>
      <Title
        title="دسته‌بندی‌ها"
        subtitle="دسته‌ها را در چند سطح مرتب کن؛ شمارش هر شاخه محصولات بایگانی‌شده را هم دربرمی‌گیرد."
      >
        <button
          className="btn"
          onClick={() =>
            open({
              id: '',
              name: '',
              image: '',
              slug: '',
              description: '',
              parent_id: null,
              is_active: true,
            })
          }
        >
          <Plus size={16} />
          دستهٔ اصلی
        </button>
      </Title>
      <div className="admin-card category-tree-card">
        <div className="category-tree-toolbar">
          <label className="admin-search">
            <Search size={17} />
            <input
              value={query}
              maxLength={100}
              placeholder="جستجوی نام، نامک یا توضیحات…"
              aria-label="جستجوی دسته‌بندی"
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <label>
            وضعیت
            <select value={activeFilter} onChange={(event) => setActiveFilter(event.target.value)}>
              <option value="">همه</option>
              <option value="active">فعال</option>
              <option value="inactive">غیرفعال</option>
            </select>
          </label>
          <label>
            تعداد محصول
            <select
              value={productFilter}
              onChange={(event) => setProductFilter(event.target.value)}
            >
              <option value="">همه</option>
              <option value="yes">دارای محصول</option>
              <option value="no">بدون محصول</option>
            </select>
          </label>
          <label>
            مرتب‌سازی
            <select value={sortMode} onChange={(event) => setSortMode(event.target.value)}>
              <option value="manual">ترتیب دستی</option>
              <option value="name">نام دسته</option>
              <option value="count-desc">بیشترین محصول</option>
            </select>
          </label>
          <div className="category-tree-expand-actions">
            <button
              className="btn outline small"
              type="button"
              onClick={() => setVisibleCollapsed(new Set(allBranchIds(filtered)))}
            >
              بستن همه
            </button>
            <button
              className="btn outline small"
              type="button"
              onClick={() => setVisibleCollapsed(new Set())}
            >
              بازکردن همه
            </button>
          </div>
        </div>
        {load.loading ? (
          <Loading />
        ) : load.error ? (
          <ErrorState message={load.error} retry={load.refresh} />
        ) : filtered.length ? (
          <div className="category-tree">{renderNodes(filtered, null)}</div>
        ) : (
          <div className="admin-empty">
            <Search size={30} />
            <h3>{hasFilters ? 'دسته‌ای مطابق جستجو پیدا نشد' : 'هنوز دسته‌بندی ثبت نشده است.'}</h3>
            {!hasFilters && (
              <button
                className="btn outline small"
                type="button"
                onClick={() =>
                  open({
                    id: '',
                    name: '',
                    image: '',
                    slug: '',
                    description: '',
                    parent_id: null,
                    is_active: true,
                  })
                }
              >
                ساخت دستهٔ اصلی
              </button>
            )}
          </div>
        )}
      </div>
      {edit && (
        <div className="overlay">
          <form
            className="modal wide form-stack category-editor"
            onSubmit={async (event) => {
              event.preventDefault();
              const submittedForm = event.currentTarget;
              if (busy || artworkBusy) return;
              setBusy(true);
              setError('');
              const body = {
                name: edit.name,
                image: edit.image || '',
                slug: edit.slug || '',
                description: edit.description || '',
                parent_id: edit.parent_id || null,
                is_active: edit.is_active !== false,
              };
              try {
                await api('/admin/categories' + (edit.id ? '/' + edit.id : ''), {
                  method: edit.id ? 'PUT' : 'POST',
                  body: JSON.stringify(body),
                });
                load.refresh();
                setEdit(null);
                submittedForm.dispatchEvent(new Event('admin:saved', { bubbles: true }));
                toast('دسته‌بندی ذخیره شد');
              } catch (error) {
                setError((error as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <fieldset className="admin-form-fields" disabled={busy}>
              <div className="drawer-head">
                <h3>{edit.id ? 'ویرایش دسته‌بندی' : 'دسته‌بندی جدید'}</h3>
                <button
                  type="button"
                  className="icon-button"
                  disabled={busy || artworkBusy}
                  onClick={() => setEdit(null)}
                  aria-label="بستن"
                >
                  <X />
                </button>
              </div>
              <label>
                نام دسته‌بندی
                <input
                  required
                  minLength={1}
                  maxLength={120}
                  value={edit.name}
                  onChange={(event) => setEdit({ ...edit, name: event.target.value })}
                />
              </label>
              <label>
                نامک لاتین
                <input
                  dir="ltr"
                  maxLength={96}
                  value={edit.slug || ''}
                  placeholder="مثلاً: winter-coats"
                  onChange={(event) => setEdit({ ...edit, slug: event.target.value })}
                />
                <small className="admin-note">
                  برای نام فارسی، نامک را با حروف انگلیسی وارد کن.
                </small>
              </label>
              <label>
                توضیحات
                <textarea
                  maxLength={500}
                  value={edit.description || ''}
                  onChange={(event) => setEdit({ ...edit, description: event.target.value })}
                />
              </label>
              <label>
                دستهٔ والد
                <select
                  value={edit.parent_id || ''}
                  onChange={(event) => setEdit({ ...edit, parent_id: event.target.value || null })}
                >
                  <option value="">دستهٔ اصلی</option>
                  {parentOptions(edit).map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <CategoryArtworkField
                onBusyChange={setArtworkBusy}
                categoryName={edit.name}
                value={edit.image || ''}
                change={(image) => setEdit((current) => (current ? { ...current, image } : null))}
              />
              <label className="inline-check">
                <input
                  type="checkbox"
                  checked={edit.is_active !== false}
                  onChange={(event) => setEdit({ ...edit, is_active: event.target.checked })}
                />
                نمایش دسته در فروشگاه
              </label>
              {error && (
                <p className="error-inline" role="alert">
                  {error}
                </p>
              )}
              <div className="form-actions">
                <button className="btn" disabled={busy || artworkBusy}>
                  {busy ? 'در حال ذخیره…' : 'ذخیره دسته‌بندی'}
                </button>
                <button
                  className="btn outline"
                  type="button"
                  disabled={busy || artworkBusy}
                  onClick={() => setEdit(null)}
                >
                  انصراف
                </button>
              </div>
            </fieldset>
          </form>
        </div>
      )}
      {remove && (
        <Confirm
          title="حذف دسته‌بندی"
          text={`«${remove.name}» حذف شود؟ دستهٔ دارای زیرشاخه یا محصول قابل حذف نیست.`}
          onClose={() => setRemove(null)}
          busy={busy}
          onConfirm={async () => {
            if (busy) return;
            setBusy(true);
            try {
              await api('/admin/categories/' + remove.id, { method: 'DELETE' });
              load.refresh();
              setRemove(null);
              toast('دسته‌بندی حذف شد');
            } catch (error) {
              toast((error as Error).message, true);
            } finally {
              setBusy(false);
            }
          }}
        />
      )}
    </>
  );
}
