export function catalogueQuery(entries: Iterable<[string, string | string[] | undefined]>) {
  const query = new URLSearchParams();
  for (const [name, value] of entries) {
    if (value === undefined) continue;
    const values = Array.isArray(value) ? value : [value];
    if (name === 'category_ids') {
      for (const id of values) query.append(name, id);
    } else if (values.length && !query.has(name)) {
      query.set(name, values[0]);
    }
  }
  return query.toString();
}
