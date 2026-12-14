import type { Lang } from '../i18n/dict';

/**
 * 博客（Field Notes）内容源。
 * 新增一篇：复制一个对象，填 title/excerpt/body 的 [zh, en] 两份，date 升序排序。
 * 正文用区块数组而不是 Markdown，静态构建、零依赖，双语结构天然对齐。
 */
export type BlogCategory = 'ai' | 'agents' | 'models';
export const BLOG_CATEGORIES = ['ai', 'agents', 'models'] as const;

export type Block =
  | { k: 'p'; t: string }
  | { k: 'h'; t: string }
  | { k: 'ul'; items: string[] }
  | { k: 'quote'; t: string }
  | { k: 'note'; t: string }
  | { k: 'links'; items: [label: string, href: string][] };

export interface BlogPost {
  slug: string;
  date: string;
  category: BlogCategory;
  minutes: number;
  tags: string[];
  title: [zh: string, en: string];
  excerpt: [zh: string, en: string];
  body: [zh: Block[], en: Block[]];
}

export const BLOG_POSTS: BlogPost[] = [
  {
    slug: 'how-we-score',
    date: '2026-12-14',
    category: 'agents',
    minutes: 5,
    tags: ['method', 'scoring', 'forms'],
    title: ['我们如何给 agent 打分（以及为什么从不跨形态排名）', 'How we score agents — and why we never rank across forms'],
    excerpt: [
      '一个 CLI 工具和一个 IDE 插件解决的不是同一个问题。把它们放进同一张表，数字看起来可比，结论却不可用。',
      'A CLI tool and an IDE plugin do not solve the same problem. Put them in one table and the numbers look comparable while the conclusion stops being usable.',
    ],
    body: [
      [
        { k: 'p', t: '索引里的每个分数，只在同一形态内比较。CLI、IDE 插件、桌面应用、框架、平台各有自己的榜，跨形态的绝对分没有意义。' },
        { k: 'h', t: '三个信号，一个分数' },
        { k: 'p', t: '综合分由星标、安装量与活跃度合成，先转成形态度内的分位，再加权。缺一项不会补零，而是用现有信号重新归一化，避免“没数据等于差”。' },
        {
          k: 'ul',
          items: [
            '星标：社区关注度。闭源项目通常没有，不能当作质量证据。',
            '安装量：npm / PyPI 下载或公开安装数。跨生态口径不同，所以只在形态内比较。',
            '活跃度：最近发版与提交。它衡量维护，不衡量能力。',
          ],
        },
        { k: 'h', t: '数据完整度 L1–L3' },
        { k: 'p', t: 'L1 有完整信号，L2 有部分信号，L3 只有静态事实。L3 不进主榜排名——用半个数据下结论，比不排名更糟。' },
        { k: 'note', t: '分数是证据的压缩，不是质量判决。选型时先看形态与任务，再读分数。' },
        {
          k: 'links',
          items: [
            ['完整口径与权重', '/about/'],
            ['开源榜', '/top/open/all/month/'],
            ['闭源榜', '/top/closed/all/month/'],
          ],
        },
      ],
      [
        { k: 'p', t: 'Every score in the index is compared inside one form. CLI tools, IDE extensions, desktop apps, frameworks and platforms each get their own board; an absolute score across forms means nothing.' },
        { k: 'h', t: 'Three signals, one score' },
        { k: 'p', t: 'The composite combines stars, installs and activity. Each is converted to a percentile within the form, then weighted. A missing signal is not zeroed out — the remaining signals are renormalized, so “no data” never reads as “bad”.' },
        {
          k: 'ul',
          items: [
            'Stars: community attention. Closed-source projects usually have none, so stars are not quality evidence.',
            'Installs: npm / PyPI downloads or public install counts. Definitions differ by ecosystem, which is why comparison stays within a form.',
            'Activity: latest release and commit. It measures maintenance, not capability.',
          ],
        },
        { k: 'h', t: 'Evidence levels L1–L3' },
        { k: 'p', t: 'L1 has the full signal set, L2 has some, L3 has static facts only. L3 entries are not ranked on the main board — a conclusion from half the data is worse than no rank.' },
        { k: 'note', t: 'A score compresses evidence; it is not a verdict on quality. Pick the form and the task first, then read the number.' },
        {
          k: 'links',
          items: [
            ['Full method and weights', '/about/'],
            ['Open board', '/top/open/all/month/'],
            ['Closed board', '/top/closed/all/month/'],
          ],
        },
      ],
    ],
  },
  {
    slug: 'stars-are-not-adoption',
    date: '2026-12-12',
    category: 'agents',
    minutes: 4,
    tags: ['stars', 'installs', 'signals'],
    title: ['Star 不是采用率：三个信号要一起读', 'Stars are not adoption: read three signals together'],
    excerpt: [
      '收藏、安装、持续使用是三件事。单独看任何一个，都会把“被讨论”误当成“被使用”。',
      'Bookmarking, installing and actually running are three different things. Any one alone mistakes attention for use.',
    ],
    body: [
      [
        { k: 'p', t: 'Star 是收藏夹里的一个动作，安装是下载，持续使用是另一回事。把三者分开看，榜单才有解释力。' },
        { k: 'h', t: '每种信号的盲区' },
        {
          k: 'ul',
          items: [
            '星标高、安装低：关注度先行，可能刚发布，也可能只是话题性强。',
            '安装高、星标低：工具型或作为依赖被集成，用户不一定知道它的名字。',
            '活跃度骤降：不一定是项目变差，但维护风险需要单独确认。',
          ],
        },
        { k: 'h', t: '怎么读一个 agent' },
        { k: 'p', t: '先看它解决的任务，再看形态是否匹配，最后把星标、安装量与最近发版放在一起。闭源 agent 没有星标，安装量也常缺失，此时发版节奏与用量榜更可靠。' },
        { k: 'note', t: '一个数字只回答一个问题。三个数字放一起，才回答“该不该试”。' },
        {
          k: 'links',
          items: [
            ['开源榜（星标 + 安装）', '/top/open/all/month/'],
            ['闭源榜（发版 + 事实）', '/top/closed/all/month/'],
            ['用量榜（实际在跑）', '/usage/'],
          ],
        },
      ],
      [
        { k: 'p', t: 'A star is a bookmark, an install is a download, and sustained use is something else again. Separate the three and the board starts explaining itself.' },
        { k: 'h', t: 'What each signal misses' },
        {
          k: 'ul',
          items: [
            'High stars, low installs: attention is ahead of adoption — a new launch, or a project with a strong story.',
            'High installs, low stars: a utility or a dependency pulled in by other tools; users may never learn its name.',
            'A sudden drop in activity: not proof the project got worse, but maintenance risk worth checking on its own.',
          ],
        },
        { k: 'h', t: 'How to read one agent' },
        { k: 'p', t: 'Start with the task it solves, check whether the form fits, then read stars, installs and the latest release together. Closed agents have no stars and often no install counts; release cadence and the usage board are stronger evidence there.' },
        { k: 'note', t: 'One number answers one question. Three numbers together answer “should I try this?”' },
        {
          k: 'links',
          items: [
            ['Open board — stars + installs', '/top/open/all/month/'],
            ['Closed board — releases + facts', '/top/closed/all/month/'],
            ['Usage board — what actually runs', '/usage/'],
          ],
        },
      ],
    ],
  },
  {
    slug: 'open-vs-closed-2026',
    date: '2026-12-11',
    category: 'ai',
    minutes: 5,
    tags: ['open-source', 'harness', 'industry'],
    title: ['2026 年的开源与闭源：差距更多在 harness', 'Open vs closed in 2026: the gap moved to the harness'],
    excerpt: [
      '基础模型在收敛，产品体验的差异却来自工具调用、上下文管理、评测与分发。开源不等于可复现，闭源也不等于不可评估。',
      'Base models are converging; product experience now diverges on tool use, context management, evaluation and distribution. Open is not the same as reproducible, and closed is not the same as unmeasurable.',
    ],
    body: [
      [
        { k: 'p', t: '“开源追上了吗”是一个被问错的问题。权重只是起点，决定体验的是外面那层工程。' },
        { k: 'h', t: '三个观察点' },
        {
          k: 'ul',
          items: [
            '更新节奏：权重开源后，发版频率与回归测试是否跟得上。',
            '许可证与自托管：能不能部署在自己的环境里，决定了它能不能进企业工作流。',
            '用量份额：OpenRouter 上的 token 份额反映真实路由，而不是发布会热度。',
          ],
        },
        { k: 'p', t: '同一个模型，换一套工具循环、上下文策略和权限模型，任务通过率会明显变化。反过来，闭源产品也可以被测量：看发版、看用量、看 Bench 的公开任务集。' },
        { k: 'h', t: '对选型的含义' },
        { k: 'p', t: '不要用“开源/闭源”替代需求判断。先写清楚任务、部署约束与预算，再分别看两边的证据层级。' },
        { k: 'note', t: '开源是一个分发方式，不是能力评级；闭源是一个商业模式，也不是。' },
        {
          k: 'links',
          items: [
            ['Bench 实测', '/bench/'],
            ['模型用量', '/usage/models/'],
            ['开源榜', '/top/open/all/month/'],
          ],
        },
      ],
      [
        { k: 'p', t: '“Has open caught up?” is the wrong question. Weights are a starting point; the engineering around them decides the experience.' },
        { k: 'h', t: 'Three things to watch' },
        {
          k: 'ul',
          items: [
            'Release cadence: once weights ship, do releases and regression tests keep pace?',
            'License and self-hosting: can it run inside your environment? That decides whether it enters a company workflow.',
            'Usage share: token share on OpenRouter reflects real routing, not launch-day attention.',
          ],
        },
        { k: 'p', t: 'The same model can move materially in task pass rate when you change the tool loop, context strategy and permission model. And closed products can be measured too: releases, usage and the public Bench task set all count.' },
        { k: 'h', t: 'What it means for choosing' },
        { k: 'p', t: 'Do not let “open” or “closed” stand in for requirements. Write down the task, deployment constraints and budget first, then read the evidence on each side.' },
        { k: 'note', t: 'Open is a distribution model, not a capability rating. Closed is a business model, not one either.' },
        {
          k: 'links',
          items: [
            ['Bench, measured', '/bench/'],
            ['Model usage', '/usage/models/'],
            ['Open board', '/top/open/all/month/'],
          ],
        },
      ],
    ],
  },
  {
    slug: 'agent-vs-model',
    date: '2026-12-10',
    category: 'models',
    minutes: 5,
    tags: ['models', 'agents', 'selection'],
    title: ['Agent 与模型：你其实在选择两个东西', 'Agent vs model: you are choosing two things'],
    excerpt: [
      '模型给能力上限，agent 把能力变成结果。先定形态与任务，再谈模型，顺序反了就会一直在换工具。',
      'The model sets the ceiling; the agent turns capability into results. Choose the form and task first — reverse the order and you will keep switching tools.',
    ],
    body: [
      [
        { k: 'p', t: '模型回答“能不能做”，agent 回答“怎么在你的工作流里做完”。两者都影响结果，但比较方式不同。' },
        { k: 'h', t: '模型：能力与价格' },
        { k: 'p', t: '模型层看三件事：任务通过率、单位成本、上下文与工具调用能力。用量榜反映路由份额，Bench 反映任务集上的实测表现，二者不能互相替代。' },
        { k: 'h', t: 'Agent：工具、权限与体验' },
        {
          k: 'ul',
          items: [
            '工具与沙箱：能不能安全地读写文件、跑命令、访问网络。',
            '上下文管理：长任务里会不会丢约束、重复劳动。',
            '计费方式：按订阅、按 token，还是按任务。',
            '更新节奏：发版是否稳定，提示词与行为是否透明。',
          ],
        },
        { k: 'note', t: '先用形态筛选 agent，再用 Bench 与用量缩小模型范围，最后用对比页逐行核对。' },
        {
          k: 'links',
          items: [
            ['Bench 实测', '/bench/'],
            ['模型用量', '/usage/models/'],
            ['逐行对比', '/compare/'],
          ],
        },
      ],
      [
        { k: 'p', t: 'A model answers “can this be done”; an agent answers “how does it get done inside my workflow”. Both shape the result, but they are compared differently.' },
        { k: 'h', t: 'Model: capability and price' },
        { k: 'p', t: 'At the model layer, watch three things: task pass rate, cost per task, and context/tool-use ability. The usage board shows routing share; Bench shows measured performance on a task set. Neither replaces the other.' },
        { k: 'h', t: 'Agent: tools, permissions and experience' },
        {
          k: 'ul',
          items: [
            'Tools and sandbox: can it safely read and write files, run commands, reach the network?',
            'Context management: does it lose constraints or repeat work on long tasks?',
            'Pricing: subscription, per token, or per task.',
            'Release cadence: are releases stable, and are prompts and behavior transparent?',
          ],
        },
        { k: 'note', t: 'Filter agents by form, narrow models with Bench and usage, then check the comparison page row by row.' },
        {
          k: 'links',
          items: [
            ['Bench, measured', '/bench/'],
            ['Model usage', '/usage/models/'],
            ['Compare side by side', '/compare/'],
          ],
        },
      ],
    ],
  },
  {
    slug: 'reading-pass-rates',
    date: '2026-12-08',
    category: 'models',
    minutes: 4,
    tags: ['bench', 'evaluation', 'uncertainty'],
    title: ['通过率能说明什么，不能说明什么', 'What pass rates do and do not tell you'],
    excerpt: [
      '通过率是任务集的函数，不是通用智商分。看区间、看尝试次数、看每次成功的成本，比看小数点更有用。',
      'A pass rate is a function of its task set, not a general intelligence score. Intervals, attempt counts and cost per success tell you more than the decimal.',
    ],
    body: [
      [
        { k: 'p', t: '任何通过率都隐含四个条件：任务集、尝试次数、判定方式、成本口径。换掉任何一个，数字就会变。' },
        { k: 'h', t: '先看区间' },
        { k: 'p', t: '一两个百分点的差距，在 95% 置信区间下往往不显著。优先看区间是否重叠，再看每次成功的成本（$/pass）和最少尝试次数。' },
        {
          k: 'ul',
          items: [
            '任务集是否公开、是否覆盖你的场景。',
            '每次任务是单次尝试还是多次取最优。',
            '失败成本：重试、人工复核、时间。',
          ],
        },
        { k: 'p', t: '当前 Bench 使用公开数据作为 BETA 示例，用来验证图表与口径；自有 trial 上线后会替换，并公开原始记录。' },
        { k: 'note', t: '通过率适合淘汰明显不合适的模型，不适合宣布一个绝对冠军。' },
        {
          k: 'links',
          items: [
            ['Bench 指数', '/bench/'],
            ['口径说明', '/about/'],
          ],
        },
      ],
      [
        { k: 'p', t: 'Every pass rate hides four conditions: the task set, the number of attempts, the grading rule and the cost basis. Change any one and the number moves.' },
        { k: 'h', t: 'Start with the interval' },
        { k: 'p', t: 'A one- or two-point gap is often not significant at a 95% confidence interval. Check whether intervals overlap, then look at cost per success ($/pass) and the minimum attempt count.' },
        {
          k: 'ul',
          items: [
            'Is the task set public, and does it cover your scenario?',
            'Is each task a single attempt, or best-of-N?',
            'What does failure cost — retries, human review, time?',
          ],
        },
        { k: 'p', t: 'Bench currently uses a public dataset as a BETA sample to validate the charts and definitions. Our own trials will replace it and publish the raw records.' },
        { k: 'note', t: 'Pass rates are good for ruling models out. They are a poor way to crown an absolute winner.' },
        {
          k: 'links',
          items: [
            ['Bench index', '/bench/'],
            ['Method', '/about/'],
          ],
        },
      ],
    ],
  },
  {
    slug: 'installed-vs-running',
    date: '2026-12-06',
    category: 'ai',
    minutes: 4,
    tags: ['usage', 'openrouter', 'evidence'],
    title: ['装了 vs 在跑：用量榜怎么读', 'Installed vs running: how to read the usage board'],
    excerpt: [
      '安装量说明“装过”，用量说明“在跑”。OpenRouter 的 token 份额只覆盖经其转发的流量，但它是目前最接近真实使用的公开证据。',
      'Installs say “was installed”; usage says “is running”. OpenRouter token share only covers traffic routed through it, but it is the closest public evidence of real use we have.',
    ],
    body: [
      [
        { k: 'p', t: '热度榜回答有多少人装了它；用量榜回答有多少请求真的经过它。两个问题，两个数字。' },
        { k: 'h', t: '口径先说清楚' },
        { k: 'p', t: '用量只统计经 OpenRouter 转发的请求。BYOK、直连供应商、私有部署都不可见；份额的分母是榜单内应用的 token 总量，不是整个市场。' },
        {
          k: 'ul',
          items: [
            '安装高、用量低：试用多，留存待验证。',
            '安装低、用量高：已经嵌进工作流，用户未必在社区里发声。',
            '两者都高：默认选择，但仍要看任务是否匹配。',
          ],
        },
        { k: 'h', t: '它不进综合分' },
        { k: 'p', t: '用量是证据，不是评分输入。它衡量分发与路由，不衡量能力；把它混进综合分会奖励渠道，而不是奖励产品。' },
        { k: 'note', t: '把用量当成“使用侧的事实”，把星标与安装当成“分发侧的事实”，两边对照着看。' },
        {
          k: 'links',
          items: [
            ['Agent 用量榜', '/usage/'],
            ['模型用量榜', '/usage/models/'],
            ['数据口径', '/about/'],
          ],
        },
      ],
      [
        { k: 'p', t: 'The heat board answers how many people installed it; the usage board answers how many requests actually went through it. Two questions, two numbers.' },
        { k: 'h', t: 'Definitions first' },
        { k: 'p', t: 'Usage counts only requests routed through OpenRouter. BYOK, direct provider traffic and private deployments are invisible; the share denominator is the top list’s total tokens, not the whole market.' },
        {
          k: 'ul',
          items: [
            'High installs, low usage: lots of trials, retention still unproven.',
            'Low installs, high usage: already embedded in a workflow; users may not be loud in the community.',
            'High on both: a default choice — still check that the task fits.',
          ],
        },
        { k: 'h', t: 'It is not part of the score' },
        { k: 'p', t: 'Usage is evidence, not a scoring input. It measures distribution and routing, not capability; folding it into the composite would reward channels instead of products.' },
        { k: 'note', t: 'Treat usage as a fact about the demand side, and stars/installs as facts about the distribution side. Read them against each other.' },
        {
          k: 'links',
          items: [
            ['Agent usage board', '/usage/'],
            ['Model usage board', '/usage/models/'],
            ['Method', '/about/'],
          ],
        },
      ],
    ],
  },
  {
    slug: 'cli-ide-desktop',
    date: '2026-12-04',
    category: 'agents',
    minutes: 4,
    tags: ['forms', 'workflow', 'selection'],
    title: ['CLI、IDE、桌面：按工作流选形态', 'CLI, IDE or desktop: choose the form by workflow'],
    excerpt: [
      '形态不是能力高低，而是工作流的接口。把任务放进 CI、编辑器，还是长时间多步执行，答案完全不同。',
      'Form is not a capability tier; it is an interface to a workflow. CI, in-editor edits and long multi-step runs each point somewhere different.',
    ],
    body: [
      [
        { k: 'p', t: '同一个模型可以出现在 CLI、IDE 插件、桌面应用和平台里。形态决定了它在哪里拿到上下文、如何执行、谁来审批。' },
        { k: 'h', t: '四种常见形态' },
        {
          k: 'ul',
          items: [
            'CLI：脚本、CI、远程机器；适合可重复、可审计的任务。',
            'IDE 插件：就地编辑与审查；减少在编辑器和终端之间切换。',
            '桌面应用：多文件任务、长会话与可视化；适合非工程师或演示场景。',
            '浏览器 / 平台：托管、协作与权限管理；适合团队与受控环境。',
          ],
        },
        { k: 'h', t: '用任务反推' },
        { k: 'p', t: '任务需要进 CI，CLI 优先；主要在编辑器里改代码，插件减少切换；需要长时间跑多步任务，桌面或平台更稳。不要因为某个 agent 分数高，就把它塞进不匹配的工作流。' },
        { k: 'note', t: '跨形态不排名。先选形态，再在同一形态里比较。' },
        {
          k: 'links',
          items: [
            ['形态说明', '/forms/'],
            ['编码推荐', '/best/coding/'],
            ['逐行对比', '/compare/'],
          ],
        },
      ],
      [
        { k: 'p', t: 'The same model can appear in a CLI, an IDE extension, a desktop app and a platform. The form decides where it gets context, how it acts, and who approves.' },
        { k: 'h', t: 'Four common forms' },
        {
          k: 'ul',
          items: [
            'CLI: scripts, CI, remote machines; suits repeatable, auditable tasks.',
            'IDE extension: in-place edits and review; less switching between editor and terminal.',
            'Desktop app: multi-file tasks, long sessions, visual feedback; good for non-engineers and demos.',
            'Browser / platform: hosting, collaboration and permissions; good for teams and controlled environments.',
          ],
        },
        { k: 'h', t: 'Work backwards from the task' },
        { k: 'p', t: 'If it must run in CI, start with a CLI. If the work happens in the editor, an extension removes friction. If it runs long multi-step jobs, desktop or platform is steadier. Do not force a high-scoring agent into a workflow it was not built for.' },
        { k: 'note', t: 'No ranking across forms. Pick the form first, then compare inside it.' },
        {
          k: 'links',
          items: [
            ['Form guides', '/forms/'],
            ['Best coding agents', '/best/coding/'],
            ['Compare side by side', '/compare/'],
          ],
        },
      ],
    ],
  },
];

export const sortPosts = (list: BlogPost[] = BLOG_POSTS): BlogPost[] =>
  [...list].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.slug < b.slug ? -1 : 1));

export const postsByCategory = (cat: BlogCategory): BlogPost[] =>
  sortPosts(BLOG_POSTS.filter((p) => p.category === cat));

export const findPost = (slug: string): BlogPost | null =>
  BLOG_POSTS.find((p) => p.slug === slug) ?? null;

export const relatedPosts = (post: BlogPost, n = 2): BlogPost[] =>
  sortPosts(BLOG_POSTS.filter((p) => p.slug !== post.slug))
    .sort((a, b) => (a.category === post.category ? -1 : 0) - (b.category === post.category ? -1 : 0))
    .slice(0, n);

export const postTitle = (p: BlogPost, lang: Lang): string => p.title[lang === 'zh' ? 0 : 1];
export const postExcerpt = (p: BlogPost, lang: Lang): string => p.excerpt[lang === 'zh' ? 0 : 1];
export const postBody = (p: BlogPost, lang: Lang): Block[] => p.body[lang === 'zh' ? 0 : 1];

export const blogCategoryLabel = (lang: Lang, cat: BlogCategory): string => {
  const zh: Record<BlogCategory, string> = { ai: 'AI 观察', agents: 'Agent 实战', models: '模型解析' };
  const en: Record<BlogCategory, string> = { ai: 'AI notes', agents: 'Agent practice', models: 'Models' };
  return (lang === 'zh' ? zh : en)[cat];
};
