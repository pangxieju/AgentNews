import { z } from 'zod';
export const Form = z.enum([
  'cli',
  'ide-plugin',
  'ide-app',
  'desktop',
  'browser',
  'framework',
  'platform',
  'autonomous',
  'assistant',
]);
export type Form = z.infer<typeof Form>;
export const OssBucket = z.enum(['open', 'semi', 'closed']);
export type OssBucket = z.infer<typeof OssBucket>;
export const SourceKind = z.enum([
  'github',
  'npm',
  'pypi',
  'crates',
  'brew',
  'vscode',
  'jetbrains',
  'chrome',
  'appstore',
  'releases',
  'openrouter',
  'phistory',
  'manual',
]);
export type SourceKind = z.infer<typeof SourceKind>;
export const SourceSchema = z.object({
  kind: SourceKind,
  identifier: z.string().min(1),
  is_primary: z.boolean().default(false),
});
export type Source = z.infer<typeof SourceSchema>;
export const AgentSchema = z.object({
  slug: z.string().regex(/^[a-z0-9-]+$/, 'slug 只能是小写字母/数字/连字符'),
  name: z.string().min(1),
  vendor: z.string().optional(),
  form: Form,
  oss_bucket: OssBucket,
  license_id: z.string().default('unknown'),
  homepage: z.string().url().optional(),
  icon: z.string().url().optional(),
  sources: z.array(SourceSchema).min(1, '至少需要一个分发渠道'),
  note: z.string().optional(),
});
export type Agent = z.infer<typeof AgentSchema>;
export const AgentsFileSchema = z
  .array(AgentSchema)
  .superRefine((agents, ctx) => {
    const seen = new Set<string>();
    for (const a of agents) {
      if (seen.has(a.slug)) {
        ctx.addIssue({
          code: 'custom',
          path: [a.slug],
          message: `duplicate slug: ${a.slug}`,
        });
      }
      seen.add(a.slug);
      const primaryGitHub = a.sources.find(
        (s) => s.kind === 'github' && s.is_primary,
      );
      if (a.oss_bucket === 'closed' && primaryGitHub) {
        ctx.addIssue({
          code: 'custom',
          path: [a.slug, 'sources'],
          message: `${a.slug}: closed source 不得以 github 为主渠道（闭源判定按 License，不按分发渠道）`,
        });
      }
    }
  });
type MetricKey =
  | 'stars'
  | 'forks'
  | 'contributors'
  | 'open_issues'
  | 'last_commit'
  | 'last_release'
  | 'npm_weekly_dl'
  | 'npm_monthly_dl'
  | 'pypi_monthly_dl'
  | 'vscode_installs'
  | 'jetbrains_downloads'
  | 'discord_members'
  | 'repo_created'
  | 'version'
  | 'version_at'
  | 'version_source'
  | 'release_tag'
  | 'release_name'
  | 'release_notes'
  | 'release_url'
  | 'openrouter_tokens_day'
  | 'openrouter_tokens_week'
  | 'openrouter_tokens_month'
  | 'openrouter_requests_day'
  | 'openrouter_requests_week'
  | 'openrouter_requests_month'
  | 'openrouter_rank_day'
  | 'openrouter_rank_week'
  | 'openrouter_rank_month'
  | 'openrouter_category'
  | 'prompt_version'
  | 'prompt_version_at'
  | 'prompt_versions'
  | 'prompt_snapshots';
export type Metrics = Partial<Record<MetricKey, number | string | null>>;
export const SCORE_VERSION = 'v3';
export type ScoreRow = {
  slug: string;
  name: string;
  form: Form;
  oss_bucket: OssBucket;
  score: number | null;
  rank_in_form: number | null;
  delta_1d: number | null;
  delta_7d: number | null;
  installs_delta_7d?: number | null;
  installs_delta_30d?: number | null;
  growth_7d_installs_pct?: number | null;
  growth_30d_installs_pct?: number | null;
  delta_30d: number | null;
  growth_7d_pct: number | null;
  growth_30d_pct: number | null;
  growth_pct?: number | null;
  growth_window?: '30d' | '14d' | '7d' | null;
  score_basis?: string[];
  metrics: {
    stars: number | null;
    forks: number | null;
    contributors: number | null;
    installs: number | null;
    activity: number | null;
    last_release: string | null;
    open_issues?: number | null;
    last_commit?: string | null;
    repo_created?: string | null;
    installs_1d_ago?: number | null;
    installs_7d_ago?: number | null;
    installs_30d_ago?: number | null;
    version: string | null;
    version_at: string | null;
    version_source: string | null;
    release_tag: string | null;
    release_notes: string | null;
    release_url: string | null;
    openrouter_tokens_day?: number | null;
    openrouter_tokens_week?: number | null;
    openrouter_tokens_month?: number | null;
    openrouter_requests_day?: number | null;
    openrouter_requests_week?: number | null;
    openrouter_requests_month?: number | null;
    openrouter_rank_day?: number | null;
    openrouter_rank_week?: number | null;
    openrouter_rank_month?: number | null;
    openrouter_category?: string | null;
    prompt_version?: string | null;
    prompt_version_at?: string | null;
    prompt_versions?: number | null;
    prompt_snapshots?: number | null;
  };
  age_days: number | null;
  first_listed: string | null;
  data_level: 'L1' | 'L2' | 'L3';
  flags: string[];
  score_version: typeof SCORE_VERSION;
};
export const FORMS: Form[] = [
  'cli',
  'ide-plugin',
  'ide-app',
  'desktop',
  'browser',
  'framework',
  'platform',
  'autonomous',
  'assistant',
];
