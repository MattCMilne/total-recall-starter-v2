// What a shared page can't show. Plain rules, so a test can read them without a database.
/** What would be missing for whoever opens it, said before anybody is asked. */
export function wontShow(html) {
  if (/<script\b/i.test(html)) return 'Scripts don’t run on a shared page. Draw charts as SVG or plain HTML, and take the script out.';
  if (/<(iframe|object|embed|form)\b/i.test(html)) return 'Frames and forms don’t work on a shared page. Take them out.';
  if (/<link\b[^>]*stylesheet/i.test(html) || /@import\b/i.test(html)) return 'A shared page loads nothing from elsewhere. Put the styles in a <style> block in the page.';
  if (/<img\b[^>]*\bsrc\s*=(?!\s*["']?data:)/i.test(html)) return 'A shared page loads nothing from elsewhere. Put each picture in the page itself, as a data: address.';
  return null;
}
