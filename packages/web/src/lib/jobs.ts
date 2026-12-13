/**
 * 任务门（job）配置 —— 首页入口与 /best 答案页共用的唯一事实源。
 *
 * 设计原则：
 * - 只按「用户要做什么」分组，不按内部形态命名；
 * - 形态只用于限定可比的条目范围，绝不跨形态合成一个总冠军；
 * - 文案中英一体，页面不各自硬编码。
 */

import type { ScoreRow } from '@agentnews/core';
import type { Lang } from '../i18n/dict';
import { isListed } from './shared';

export type JobId = 'coding' | 'research' | 'automation';
export const JOB_IDS: readonly JobId[] = ['coding', 'research', 'automation'] as const;

export function isJobId(v: string | undefined): v is JobId {
  return v === 'coding' || v === 'research' || v === 'automation';
}

type Bi = { zh: string; en: string };

export type Job = {
  /** 参与该任务的形态（内部键） */
  forms: readonly string[];
  label: Bi;
  /** 任务门上的短标题 */
  door: Bi;
  /** 任务门描述 */
  doorDesc: Bi;
  /** 答案页标题 */
  title: Bi;
  /** 答案页导语 */
  lede: Bi;
  /** “怎么选”三条 */
  scenarios: Bi[];
  /** FAQ 三条 */
  faq: { q: Bi; a: Bi }[];
};

export const JOBS: Record<JobId, Job> = {
  coding: {
    forms: ['cli', 'ide-plugin', 'ide-app'],
    label: { zh: '编码', en: 'Coding' },
    door: { zh: '写代码 / 改仓库', en: 'Write & refactor code' },
    doorDesc: {
      zh: '终端、IDE 插件、AI IDE 放在一张表里比。',
      en: 'Terminal agents, IDE extensions and AI IDEs, compared in one table.',
    },
    title: { zh: '最好的 AI 编码 agent', en: 'The best AI coding agents' },
    lede: {
      zh: '综合热度 + 实测通过率 + 每次通过成本，同形态内比较；跨形态只作参考，不合成一个总冠军。',
      en: 'Adoption score, measured pass rate and cost per pass, compared within form. Cross-form figures are reference only — never one overall champion.',
    },
    scenarios: [
      { zh: '大规模仓库改造：优先综合分最高、且安装量仍在上涨的。', en: 'Large repo refactors: pick the highest score whose installs are still rising.' },
      { zh: '在编辑器里行内改：选插件类；需要全仓库改动再上 CLI。', en: 'Inline edits inside the editor: choose an extension; reach for a CLI for whole-repo work.' },
      { zh: '预算敏感：比 $/pass，而不是比总分。', en: 'Budget-sensitive: compare $/pass, not the composite score.' },
    ],
    faq: [
      {
        q: { zh: '为什么不同形态不合成一个总分？', en: 'Why not one total score across forms?' },
        a: {
          zh: '终端、插件、AI IDE 的使用方式不同。硬合并会把卡车和轿车按销量排在一起。我们只在形态内比较，跨形态数据明确标注「仅供参考」。',
          en: 'Terminal agents, extensions and AI IDEs work differently. Merging them would rank trucks and cars by sales. We compare within form and label cross-form figures as reference only.',
        },
      },
      {
        q: { zh: '通过率可信吗？', en: 'Can I trust the pass rate?' },
        a: {
          zh: '当前通过率来自公开数据集，是 BETA 示例，带 95% 置信区间。自有评测上线后会替换，并公开原始 trial、版本与运行日期。',
          en: 'Pass rates currently come from a public dataset as a BETA sample, with 95% confidence intervals. Once our own trials run, they replace it with raw trials, versions and run dates.',
        },
      },
      {
        q: { zh: '开源和闭源怎么选？', en: 'Open source or closed?' },
        a: {
          zh: '开源看 License 与维护活跃度，闭源看定价与数据覆盖。缺数据时我们不编排名，只标注「数据未公开」。',
          en: 'For open source, check the license and maintenance activity; for closed source, check pricing and coverage. When data is missing we do not invent a rank — we mark it.',
        },
      },
    ],
  },
  research: {
    forms: ['browser', 'assistant'],
    label: { zh: '研究', en: 'Research' },
    door: { zh: '查资料 / 做分析', en: 'Research & analyze' },
    doorDesc: {
      zh: '浏览器与助手类，按可靠性与成本排。',
      en: 'Browser and assistant agents, ranked by reliability and cost.',
    },
    title: { zh: '最好的 AI 研究 / 浏览器 agent', en: 'The best AI research agents' },
    lede: {
      zh: '读长文、做综述、跨站取证 —— 这类任务看的是稳定性和单次成本，不是单纯的热度。',
      en: 'Long reads, literature reviews and cross-site evidence: reliability and cost per run matter more than raw popularity.',
    },
    scenarios: [
      { zh: '要读长文、做综述：先看浏览器类的稳定性与成功率。', en: 'Long reads and reviews: start with the stability of browser agents.' },
      { zh: '要接内部知识：优先可私有化 / 开源的方案。', en: 'Internal knowledge: prefer something you can self-host or run open source.' },
      { zh: '要便宜：比单次任务成本，而不是比安装量。', en: 'Cost: compare cost per task, not install counts.' },
    ],
    faq: [
      {
        q: { zh: '浏览器类和助手类有什么区别？', en: 'Browser agents vs assistants?' },
        a: {
          zh: '浏览器类自己打开网页、抓取与核对；助手类更偏向对话与总结。取证类任务优先浏览器，问答类优先助手。',
          en: 'Browser agents open pages, fetch and verify; assistants lean toward conversation and summarization. Prefer browsers for evidence gathering, assistants for Q&A.',
        },
      },
      {
        q: { zh: '数据不全的产品还能信吗？', en: 'What if data is incomplete?' },
        a: {
          zh: '数据不全的条目会标注「数据未公开 / 数据不全」，不占名次。你可以把它当候选，但决策前先看官方定价与限制。',
          en: 'Incomplete entries are marked and do not take a rank. Treat them as candidates, then check official pricing and limits before deciding.',
        },
      },
      {
        q: { zh: '怎么比较不同产品的成本？', en: 'How do I compare cost?' },
        a: {
          zh: '我们展示单次任务成本与用量口径；不同计费方式（订阅 / 按量）不能直接相加，页面会标注口径来源。',
          en: 'We show cost per task with its basis. Subscription and usage-based pricing cannot be summed directly; each figure names its basis.',
        },
      },
    ],
  },
  automation: {
    forms: ['autonomous', 'platform', 'framework'],
    label: { zh: '自动化', en: 'Automation' },
    door: { zh: '跑重复流程', en: 'Automate repeat work' },
    doorDesc: {
      zh: '自主、平台与框架类，按稳定性、可编排性与价格排。',
      en: 'Autonomous, platform and framework agents, ranked by stability, orchestration and price.',
    },
    title: { zh: '最好的 AI 自动化 agent', en: 'The best AI automation agents' },
    lede: {
      zh: '把重复流程交给 agent：看能不能编排、能不能自托管、维护是否跟得上，而不是只看 star。',
      en: 'Hand repeat work to an agent: look at orchestration, self-hosting and maintenance, not stars alone.',
    },
    scenarios: [
      { zh: '串联多步流程：看平台类的编排与重试能力。', en: 'Multi-step flows: check orchestration and retry behavior in platform agents.' },
      { zh: '要自托管 / 数据不出内网：看框架类与 License。', en: 'Self-hosted or air-gapped: check framework agents and their licenses.' },
      { zh: '要少维护：看发版频率与社区活跃度。', en: 'Low maintenance: check release cadence and community activity.' },
    ],
    faq: [
      {
        q: { zh: '平台类和框架类怎么选？', en: 'Platform or framework?' },
        a: {
          zh: '要开箱即用、少写代码选平台；要深度定制、接内部系统选框架。两者不可直接按总分比较。',
          en: 'Choose a platform for out-of-the-box use with less code; choose a framework for deep customization and internal systems. They are not comparable on one score.',
        },
      },
      {
        q: { zh: '自动化 agent 的安全怎么评估？', en: 'How do I assess safety?' },
        a: {
          zh: '我们只引用官方安全公告，不做评级。上线前请确认权限范围、沙箱与可回滚性。',
          en: 'We cite official advisories only and do not grade security. Before shipping, verify permissions, sandboxing and rollback.',
        },
      },
      {
        q: { zh: '价格怎么看？', en: 'How is price shown?' },
        a: {
          zh: '能核实的定价展示在详情页；无法核实的标「定价未知」，不做估算。',
          en: 'Verified pricing appears on the detail page; unverified pricing is marked unknown rather than estimated.',
        },
      },
    ],
  },
};

/** 某任务下、参与排名的条目（已剔除误分类、无分条目），按综合分降序 */
export function jobRows<T extends Pick<ScoreRow, 'slug' | 'form' | 'score'>>(
  rows: readonly T[],
  job: JobId,
): T[] {
  const forms = new Set(JOBS[job].forms);
  return rows
    .filter((r) => isListed(r) && forms.has(r.form) && r.score != null)
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
}

export const jobLabel = (lang: Lang, job: JobId) => JOBS[job].label[lang];
