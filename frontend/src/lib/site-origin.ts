export function siteOrigin() {
  const configured = process.env.APP_ORIGIN?.split(',').map(origin => origin.trim()).find(Boolean);
  return new URL(configured || 'http://localhost:3000').origin;
}
