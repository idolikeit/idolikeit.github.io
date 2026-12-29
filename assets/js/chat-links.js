const PRODUCT_LINKS = {
  textview: 'https://github.com/idolikeit/TextViewer',
  textrefine: 'https://github.com/idolikeit/TextRefiner',
};
const PRODUCT_RELEASE_TAGS = {
  textview: 'TextViewer',
  textrefine: 'TextRefiner',
};

const PRODUCT_OR_FILE_PATTERN = /\b((?:textviewer|textview|textrefiner|textrefine)(?:[-_ ]v?\d+(?:\.\d+){1,3}(?:[-_][\w.-]+)?)?\.(?:7z|zip|exe|msi))\b|\b(textviewer|textview|textrefiner|textrefine)\b/giu;

export function linkifyChatMessage(value) {
  const text = String(value ?? '');
  const parts = [];
  let lastIndex = 0;

  for (const match of text.matchAll(PRODUCT_OR_FILE_PATTERN)) {
    const [matchedText, fileName, productName] = match;
    const start = match.index;
    if (start > lastIndex) parts.push({ text: text.slice(lastIndex, start), href: '' });

    const productKey = (fileName || productName).toLowerCase().startsWith('textview')
      ? 'textview'
      : 'textrefine';
    const href = fileName
      ? `https://github.com/idolikeit/download/releases/download/${PRODUCT_RELEASE_TAGS[productKey]}/${encodeURIComponent(fileName)}`
      : PRODUCT_LINKS[productKey];
    parts.push({ text: matchedText, href });
    lastIndex = start + matchedText.length;
  }

  if (lastIndex < text.length) parts.push({ text: text.slice(lastIndex), href: '' });
  return parts;
}