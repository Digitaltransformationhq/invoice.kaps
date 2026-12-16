// Supabase cuts a reply off at 1,000 rows by default and does not say so. Use
// this where a missing row makes the answer wrong, such as a tax return.

interface Page<T> {
  data: T[] | null;
  error: any;
}

/**
 * Every row of a query, a page at a time. `fetchPage` must order by id and,
 * when given an id, return only the rows after it.
 *
 * Going by id, not by position, means a row saved meanwhile cannot make another
 * be skipped or read twice. It stops at an empty page, not a short one, because
 * the server may allow fewer rows than we expect. If any page fails there is no
 * data at all: part of the rows would look like a complete answer.
 */
export async function fetchAllRows<T extends { id: string }>(
  fetchPage: (afterId: string | null) => PromiseLike<Page<T>>,
): Promise<Page<T>> {
  const rows: T[] = [];
  for (;;) {
    const { data, error } = await fetchPage(rows.length ? rows[rows.length - 1].id : null);
    if (error) return { data: null, error };
    if (!data || data.length === 0) return { data: rows, error: null };
    rows.push(...data);
  }
}
