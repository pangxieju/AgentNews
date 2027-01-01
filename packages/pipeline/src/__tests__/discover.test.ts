import { describe, expect, it } from 'vitest';
import { guessFormText, marketplaceUrl, normRepoUrl, parseMarketplace } from '../discover.js';

describe('normRepoUrl', () => {
  it('从 npm links.repository 归一成 owner/repo', () => {
    for (const [input, expected] of [['https://github.com/sst/opencode', 'sst/opencode'], ['git+https://github.com/Aider-AI/aider.git', 'Aider-AI/aider'], ['https://github.com/owner/repo.git', 'owner/repo'], ['git://github.com/owner/repo.git#main', 'owner/repo'], ['github:owner/repo', 'owner/repo'], ['https://github.com/owner/repo/tree/main/packages/cli', 'owner/repo']] as const) expect(normRepoUrl(input)).toBe(expected);
  });
  it('非 GitHub / 空值 → 空串', () => { for (const input of ['', null, undefined, 'https://gitlab.com/owner/repo', 'https://example.com/repo']) expect(normRepoUrl(input)).toBe(''); });
});
describe('marketplaceUrl', () => {
  it('按 publisher.extension 生成商店页面', () => { expect(marketplaceUrl('GitHub.copilot')).toBe('https://marketplace.visualstudio.com/items?itemName=GitHub.copilot'); });
});
describe('parseMarketplace', () => {
  it('拍平 results[].extensions[]，缺失结构不崩', () => {
    const body = { results: [{ extensions: [{ extensionName: 'copilot', displayName: 'GitHub Copilot', statistics: [{ statisticName: 'install', value: 42 }] }] }, { extensions: [{ extensionName: 'roo-code', displayName: 'Roo Code' }] }] };
    const out = parseMarketplace(body);
    expect(out).toHaveLength(2); expect(out[0]?.displayName).toBe('GitHub Copilot'); expect(out[1]?.extensionName).toBe('roo-code');
  });
  it('结构异常 → 空数组', () => { for (const bad of [null, {}, { results: 'nope' }, { results: [{}] }]) expect(parseMarketplace(bad)).toEqual([]); });
});
describe('guessFormText', () => {
  it('按描述关键词给出形态猜测（兜底 ? 不猜）', () => {
    expect(guessFormText('multi-agent orchestrator framework for python')).toBe('framework');
    expect(guessFormText('browser agent built on playwright')).toBe('browser');
    expect(guessFormText('VS Code extension for AI coding')).toBe('ide-plugin');
    expect(guessFormText('terminal coding agent for your shell')).toBe('cli');
    expect(guessFormText('a desk lamp')).toBe('?');
  });
});
