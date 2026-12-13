import type { Lang } from '../i18n/dict';

export type NewsItem = {
  source: string;
  /** ISO 日期，展示时只取月-日 */
  date: string;
  url: string;
  title: Record<Lang, string>;
  tag: Record<Lang, string>;
};

/**
 * 人工筛选的 AI 行业动态：优先模型发布、agent 生态、可验证的实战与安全研究。
 * 只保留一手来源或可核对原始事实的报道；更新时按价值排序，而不是机械按时间。
 */
export const NEWS: NewsItem[] = [
  {
    source: 'OpenAI',
    date: '2026-12-11',
    url: 'https://openai.com/index/introducing-gpt-6-3-astra',
    title: {
      en: 'Introducing GPT-6.3 Astra',
      zh: 'OpenAI 发布 GPT-6.3 Astra',
    },
    tag: { en: 'Model release', zh: '模型发布' },
  },
  {
    source: 'Google',
    date: '2026-12-09',
    url: 'https://blog.google/innovation-and-ai/technology/developers-tools/google-ai-ultra-eligible-coding-agents/',
    title: {
      en: 'Google AI Ultra now works inside eligible coding agents',
      zh: 'Google AI Ultra 订阅接入受支持的编码 agent',
    },
    tag: { en: 'Developer tools', zh: '开发者工具' },
  },
  {
    source: 'OpenAI',
    date: '2026-12-11',
    url: 'https://openai.com/business/customer-stories/mozilla-firefox-security',
    title: {
      en: 'Mozilla used GPT-6 Cyber to find 146 Firefox bugs',
      zh: 'Mozilla 用 GPT-6 Cyber 找出 146 个 Firefox 漏洞',
    },
    tag: { en: 'Case study', zh: '实战案例' },
  },
  {
    source: 'Anthropic',
    date: '2026-11-20',
    url: 'https://www.anthropic.com/news/ipo-close',
    title: {
      en: 'Anthropic closes its initial public offering',
      zh: 'Anthropic 完成 IPO 交割',
    },
    tag: { en: 'Industry', zh: '行业' },
  },
  {
    source: 'The Verge',
    date: '2026-12-12',
    url: 'https://www.theverge.com/ai-artificial-intelligence/1055420/researchers-derailed-ai-cyberattacks-with-video-games',
    title: {
      en: 'Researchers derailed AI cyberattacks with video games',
      zh: '研究者用电子游戏化解 AI 网络攻击',
    },
    tag: { en: 'Safety research', zh: '安全研究' },
  },
  {
    source: 'Anthropic',
    date: '2026-10-22',
    url: 'https://www.anthropic.com/news/donating-agent-skills-to-the-agentic-ai-foundation',
    title: {
      en: 'Anthropic donates Agent Skills to the Agentic AI Foundation',
      zh: 'Anthropic 将 Agent Skills 捐赠给 Agentic AI Foundation',
    },
    tag: { en: 'Open standard', zh: '开放标准' },
  },
];
