# vendor

- `chart-4.4.7.umd.min.js` — [Chart.js](https://www.chartjs.org/) 4.4.7, MIT License.
  - 来源：`https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js`
  - 用途：`functions/stats/[[path]].ts` 的私有统计图表（自托管，避免第三方 CDN 延迟）。
  - 升级：下载新的固定版本并同步修改统计函数里的 `/vendor/chart-*.umd.min.js` 引用与 `_headers` 无需变更。