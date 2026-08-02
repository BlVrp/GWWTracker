export const fmtDuration = s => {
  s = Math.round(s);
  if (s < 60) return s + 's';
  if (s < 3600) return Math.floor(s/60) + 'm ' + (s%60) + 's';
  return Math.floor(s/3600) + 'h ' + Math.floor((s%3600)/60) + 'm';
};

export const fmtTime = s => {
  const h = Math.floor(s/3600), m = Math.floor((s%3600)/60), se = s%60;
  return String(h).padStart(2,'0') + ':' + String(m).padStart(2,'0') + ':' + String(se).padStart(2,'0');
};
