import { describe, expect, it } from 'vitest';
import { cleanChatName } from './chatName';

describe('cleanChatName', () => {
  it('keeps ordinary names, Chinese included', () => {
    expect(cleanChatName('第二周目 · 雨夜')).toBe('第二周目 · 雨夜');
    expect(cleanChatName('Seraphina - 2026-12-20@19h40m12s')).toBe('Seraphina - 2026-12-20@19h40m12s');
  });
  it('drops characters the server strips', () => {
    expect(cleanChatName('a/b:c*d?"e<f>g|h\\i')).toBe('abcdefghi');
    expect(cleanChatName('  结局.  ')).toBe('结局');
  });
  it('keeps names short enough that the server does not cut off .jsonl', () => {
    const long = '雨'.repeat(100);
    const out = cleanChatName(long);
    expect(new TextEncoder().encode(`${out}.jsonl`).length).toBeLessThanOrEqual(255);
    expect(out).toBe('雨'.repeat(80));
  });
  it('returns empty for names the server cannot use', () => {
    expect(cleanChatName('...')).toBe('');
    expect(cleanChatName('CON')).toBe('');
    expect(cleanChatName('///')).toBe('');
  });
});
