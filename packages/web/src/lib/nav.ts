/**
 * 客户端跳转：派发一次真实的 <a> 点击，让 Astro ClientRouter 接管。
 * 直接 location.href 会整页刷新；合成点击则保留客户端路由与过渡动画。
 */
export function visit(href: string): void {
  if (typeof document === 'undefined') return;
  const a = document.createElement('a');
  a.href = href;
  a.style.display = 'none';
  document.body.appendChild(a);
  try {
    a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
  } finally {
    a.remove();
  }
}
