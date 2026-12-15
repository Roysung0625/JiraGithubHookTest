// Both audiences in this PoC use UTC+09:00. Explicit offset avoids a change
// when the server runs in another time zone, including the GitHub runner.
export function cardDeadline(value) {
  const iso=/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/;
  if (typeof value!=='string' || !iso.test(value) || !Number.isFinite(Date.parse(value))) {
    throw new Error('INVALID_CARD_DEADLINE');
  }
  const local=new Date(Date.parse(value)+9*3600_000);
  return local.toISOString().slice(0,19).replace('T',' ')+' (한국·일본 시간)';
}
