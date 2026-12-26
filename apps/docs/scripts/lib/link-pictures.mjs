// A picture of a full screen is hard to read on a phone. Each picture of a page becomes a link to
// its own file, so a reader can open it alone and zoom in.

/** The HTML of a page with a link around every picture that stands alone in a paragraph. */
export const linkPictures = (html) =>
  html.replace(
    /<p>\s*(<img\b[^<>]*?\ssrc="([^"<>]+)"[^<>]*>)\s*<\/p>/g,
    '<p><a class="picture" href="$2">$1</a></p>',
  );
