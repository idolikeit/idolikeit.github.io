import assert from 'node:assert/strict';
import { test } from 'node:test';
import { linkifyChatMessage } from './chat-links.js';

test('links product names regardless of capitalization', () => {
  const parts = linkifyChatMessage('textview TEXTVIEW TextViewer; textrefine TEXTREFINE TextRefiner');

  assert.deepEqual(parts.filter((part) => part.href).map(({ text, href }) => [text, href]), [
    ['textview', 'https://github.com/idolikeit/TextViewer'],
    ['TEXTVIEW', 'https://github.com/idolikeit/TextViewer'],
    ['TextViewer', 'https://github.com/idolikeit/TextViewer'],
    ['textrefine', 'https://github.com/idolikeit/TextRefiner'],
    ['TEXTREFINE', 'https://github.com/idolikeit/TextRefiner'],
    ['TextRefiner', 'https://github.com/idolikeit/TextRefiner'],
  ]);
});

test('links versioned release filenames as direct downloads', () => {
  const parts = linkifyChatMessage('• TextViewer-v1.0.2-win64.7z • TextViewer-1.0.2-setup.exe');

  assert.deepEqual(parts.filter((part) => part.href).map(({ text, href }) => [text, href]), [
    [
      'TextViewer-v1.0.2-win64.7z',
      'https://github.com/idolikeit/download/releases/download/TextViewer/TextViewer-v1.0.2-win64.7z',
    ],
    [
      'TextViewer-1.0.2-setup.exe',
      'https://github.com/idolikeit/download/releases/download/TextViewer/TextViewer-1.0.2-setup.exe',
    ],
  ]);
});