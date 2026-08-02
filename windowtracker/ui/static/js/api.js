const getJson = async url => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(url + ' -> ' + r.status);
  return r.json();
};

export const fetchDates = async () => (await getJson('/api/dates')).dates;
export const fetchDay = date => getJson('/api/day?date=' + encodeURIComponent(date));
export const fetchTheme = () => getJson('/api/theme');
