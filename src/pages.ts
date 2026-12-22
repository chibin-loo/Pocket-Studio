// The look of the few web pages this server shows.

/** Makes text safe to put in a page. Names sent by other apps must always go through this. */
export const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/** A whole page. "body" is HTML, so escape anything in it that came from outside. */
export function html(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
  :root { color-scheme: light dark; }
  body { font: 1.0625rem/1.5 system-ui, sans-serif; max-width: 30rem; margin: 10vh auto; padding: 0 1.25rem; overflow-wrap: anywhere; }
  h1 { font-size: 1.5rem; line-height: 1.25; }
  h2 { font-size: 1.2rem; margin-top: 2.5rem; }
  input { font: inherit; max-width: 100%; margin-top: .5rem; }
  button, .button { font: inherit; padding: .75rem 1.5rem; margin: 0 .5rem .5rem 0; cursor: pointer; }
  .button { display: inline-block; border-radius: .5rem; background: #1f6feb; color: #fff; font-weight: 600; text-decoration: none; }
  code { user-select: all; -webkit-user-select: all; }
</style>
<h1>${escapeHtml(title)}</h1>
${body}
</html>`;
}

/** A page with one paragraph of plain text. */
export function page(title: string, text: string, status = 200, headers = new Headers()): Response {
  return htmlPage(html(title, `<p>${escapeHtml(text)}</p>`), status, headers);
}

export function htmlPage(content: string, status = 200, headers = new Headers()): Response {
  headers.set("Content-Type", "text/html; charset=utf-8");
  headers.set("X-Frame-Options", "DENY");
  return new Response(content, { status, headers });
}
