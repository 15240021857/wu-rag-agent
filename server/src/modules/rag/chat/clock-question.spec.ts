import { publishedToolNames } from './clock-question.js';

describe('publishedToolNames', () => {
  it('keeps search when the published list is empty', () => {
    expect(publishedToolNames([])).toEqual(['search_kb']);
    expect(publishedToolNames(undefined)).toEqual(['search_kb']);
  });

  it('keeps clock without adding search', () => {
    expect(publishedToolNames(['clock'])).toEqual(['clock']);
  });
});
