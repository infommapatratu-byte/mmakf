// Every "Sign out" control on the site, handled once.
//
// The logout endpoint is POST-only. A sign-out is an <a href="/api/auth/logout"
// data-signout> so it reads and behaves as a link, and this turns the click into
// the POST. Imported from the masthead (Base.astro), the operations bar and the
// staff shell. The window flag keeps the handler single even if a bundler ever
// inlines this module into more than one script on the same page — two
// handlers would send two logouts and race two navigations.
//
// Whatever the endpoint answers, the browser leaves for the public home page: a
// failed logout that leaves the person looking signed in is the worse outcome.

const w = window as unknown as { __mmakfSignout?: boolean };
if (!w.__mmakfSignout) {
  w.__mmakfSignout = true;
  document.addEventListener('click', (e) => {
    const t = (e.target as HTMLElement | null)?.closest('[data-signout]');
    if (!t) return;
    e.preventDefault();
    fetch('/api/auth/logout', { method: 'POST', keepalive: true })
      .catch(() => {})
      .then(() => { window.location.assign('/'); });
  });
}
