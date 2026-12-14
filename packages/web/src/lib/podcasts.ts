import { type Lang, t } from '../i18n/dict';

/**
 * 播客收听清单（人工策划，非搬运）。
 * 只收录有稳定官方页面的节目；不镜像音频，收听走官方 / 平台搜索。
 * 新增节目：复制一项，填 focus / why 的双语版本与 topic。
 */
export type PodcastTopic = 'ai' | 'agents' | 'models';
export const PODCAST_TOPICS = ['ai', 'agents', 'models'] as const;

export interface PodcastShow {
  slug: string;
  name: string;
  mark: string;
  hosts: string;
  topic: PodcastTopic;
  tags: string[];
  site: string;
  focus: [zh: string, en: string];
  why: [zh: string, en: string];
}

export const PODCASTS: PodcastShow[] = [
  {
    slug: 'latent-space',
    name: 'Latent Space',
    mark: 'LS',
    hosts: 'swyx & Alessio Fanelli',
    topic: 'agents',
    tags: ['engineering', 'agents', 'builders'],
    site: 'https://www.latent.space/podcast',
    focus: ['从 AI engineer 的视角谈模型、agent 与工具链：怎么做、怎么上线、哪里会坏。', 'AI engineering from the builder’s side: how models, agents and tooling are actually built and shipped.'],
    why: ['想跟工程实现与产品落地，从这个开始。', 'Start here if you care about implementation and shipping.'],
  },
  {
    slug: 'practical-ai',
    name: 'Practical AI',
    mark: 'PA',
    hosts: 'Daniel Whitenack & Chris Benson',
    topic: 'agents',
    tags: ['applied', 'tooling', 'teams'],
    site: 'https://practicalai.fm/',
    focus: ['把 AI 放进真实产品与团队流程：选型、数据、部署与维护。', 'Putting AI into real products and team workflows: selection, data, deployment and maintenance.'],
    why: ['想要落地案例和工具取舍时听。', 'Listen when you need applied cases and tooling trade-offs.'],
  },
  {
    slug: 'twiml',
    name: 'The TWIML AI Podcast',
    mark: 'TW',
    hosts: 'Sam Charrington',
    topic: 'models',
    tags: ['research', 'models', 'interviews'],
    site: 'https://twimlai.com/podcast/',
    focus: ['研究者与工程师长访谈：模型能力、训练方法、评测与部署细节。', 'Long-form interviews with researchers and engineers on capability, training, evaluation and deployment.'],
    why: ['想听研究进展和技术细节时听。', 'Listen for research progress and technical depth.'],
  },
  {
    slug: 'mlst',
    name: 'Machine Learning Street Talk',
    mark: 'ML',
    hosts: 'Tim Scarfe & Keith Duggar',
    topic: 'models',
    tags: ['research', 'philosophy', 'interviews'],
    site: 'https://www.mlst.ai/',
    focus: ['长篇深挖模型、认知与评测：研究者之间的辩论，而不是产品宣讲。', 'Long-form debates on models, cognition and evaluation — researchers arguing, not product pitches.'],
    why: ['想把“模型到底会不会推理”想清楚时听。', 'Listen when you want to think through whether models actually reason.'],
  },
  {
    slug: 'msr-podcast',
    name: 'Microsoft Research Podcast',
    mark: 'MS',
    hosts: 'Microsoft Research',
    topic: 'models',
    tags: ['research', 'labs', 'first-hand'],
    site: 'https://www.microsoft.com/en-us/research/podcast/',
    focus: ['微软研究院的官方播客：研究员亲自讲模型、系统与人机交互的一手工作。', 'The official Microsoft Research podcast: researchers explain first-hand work on models, systems and human-computer interaction.'],
    why: ['想听一手研究、少一点二手解读时听。', 'Listen for primary-source research with less second-hand commentary.'],
  },
  {
    slug: 'nvidia-ai-podcast',
    name: 'The AI Podcast · NVIDIA',
    mark: 'NV',
    hosts: 'NVIDIA',
    topic: 'models',
    tags: ['infrastructure', 'use-cases', 'short'],
    site: 'https://blogs.nvidia.com/ai-podcast/',
    focus: ['短访谈：算力、模型与应用场景，适合快速了解基础设施侧的进展。', 'Short interviews on compute, models and use cases — a quick read on the infrastructure side.'],
    why: ['想快速补齐算力与用例背景时听。', 'Listen to get up to speed on compute and use cases.'],
  },
  {
    slug: 'cognitive-revolution',
    name: 'The Cognitive Revolution',
    mark: 'CR',
    hosts: 'Nathan Labenz',
    topic: 'ai',
    tags: ['capability', 'safety', 'policy'],
    site: 'https://www.cognitiverevolution.ai/',
    focus: ['能力、安全与政策的深度对谈：模型变强之后，产品和规则怎么变。', 'Deep conversations on capability, safety and policy — how products and rules change as models improve.'],
    why: ['想理解风险、监管与长期影响时听。', 'Listen to understand risk, regulation and long-term impact.'],
  },
  {
    slug: 'eye-on-ai',
    name: 'Eye on AI',
    mark: 'EA',
    hosts: 'Craig S. Smith',
    topic: 'ai',
    tags: ['industry', 'research', 'business'],
    site: 'https://www.eye-on.ai/',
    focus: ['与研究者和创业者谈 AI 的研究进展与商业现实。', 'Conversations with researchers and founders on research progress and business reality.'],
    why: ['想同时听到研究与行业判断时听。', 'Listen for research and industry judgment in one place.'],
  },
];

export const podcastTopicLabel = (lang: Lang, topic: PodcastTopic): string => {
  const zh: Record<PodcastTopic, string> = { ai: 'AI 观察', agents: 'Agent 实战', models: '模型解析' };
  const en: Record<PodcastTopic, string> = { ai: 'AI notes', agents: 'Agent practice', models: 'Models' };
  return (lang === 'zh' ? zh : en)[topic];
};

export const showFocus = (s: PodcastShow, lang: Lang): string => s.focus[lang === 'zh' ? 0 : 1];
export const showWhy = (s: PodcastShow, lang: Lang): string => s.why[lang === 'zh' ? 0 : 1];

const enc = encodeURIComponent;
export const podcastPlatformLinks = (
  lang: Lang,
  show: PodcastShow,
): { label: string; href: string }[] => [
  { label: t(lang, 'podcast.official'), href: show.site },
  { label: 'Apple', href: `https://podcasts.apple.com/us/search?term=${enc(show.name)}` },
  { label: 'Spotify', href: `https://open.spotify.com/search/${enc(show.name)}` },
  { label: 'YouTube', href: `https://www.youtube.com/results?search_query=${enc(`${show.name} podcast`)}` },
];
