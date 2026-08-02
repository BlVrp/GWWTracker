const getJson = async url => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(url + ' -> ' + r.status);
  return r.json();
};

export const fetchDates = async () => (await getJson('/api/dates')).dates;
export const fetchDay = date => getJson('/api/day?date=' + encodeURIComponent(date));
export const fetchConfig = () => getJson('/api/settings');

/** Merge `blocks` into the config file; resolves to the saved document. */
export async function saveConfig(blocks) {
  const r = await fetch('/api/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(blocks),
  });
  if (!r.ok) throw new Error((await r.text()) || ('save failed: ' + r.status));
  return r.json();
}
