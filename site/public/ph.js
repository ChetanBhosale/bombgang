// PostHog product analytics for the landing page, blog and game.
// The project token is a public, write only key meant for browsers.
(function () {
  var params = new URLSearchParams(location.search)
  var isTest = params.get('ph_test') === '1'
  var local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname)
  // Skip automated browsers and local builds so test runs never count as players.
  if ((navigator.webdriver || local) && !isTest) {
    window.bgTrack = function () {}
    return
  }

  !function(t,e){var o,n,p,r;e.__SV||(window.posthog=e,e._i=[],e.init=function(i,s,a){function g(t,e){var o=e.split(".");2==o.length&&(t=t[o[0]],e=o[1]),t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}}(p=t.createElement("script")).type="text/javascript",p.crossOrigin="anonymous",p.async=!0,p.src=s.api_host.replace(".i.posthog.com","-assets.i.posthog.com")+"/static/array.js",(r=t.getElementsByTagName("script")[0]).parentNode.insertBefore(p,r);var u=e;for(void 0!==a?u=e[a]=[]:a="posthog",u.people=u.people||[],u.toString=function(t){var e="posthog";return"posthog"!==a&&(e+="."+a),t||(e+=" (stub)"),e},u.people.toString=function(){return u.toString(1)+".people (stub)"},o="init capture register register_once register_for_session unregister unregister_for_session getFeatureFlag getFeatureFlagPayload isFeatureEnabled reloadFeatureFlags on onFeatureFlags onSessionId identify setPersonProperties group resetGroups reset get_distinct_id get_session_id alias set_config startSessionRecording stopSessionRecording captureException opt_in_capturing opt_out_capturing has_opted_out_capturing debug".split(" "),n=0;n<o.length;n++)g(u,o[n]);e._i.push([i,s,a])},e.__SV=1)}(document,window.posthog||[]);

  var host = location.hostname === 'playbombsquad.com' ? 'https://playbombsquad.com/ingest' : 'https://us.i.posthog.com'
  posthog.init('phc_AMoDjZnmghEKQmyXAebW84BVaoDM2wWU3vrsaoFAdep7', {
    api_host: host,
    ui_host: 'https://us.posthog.com',
    person_profiles: 'identified_only',
    capture_pageview: 'history_change',
    capture_pageleave: true,
    capture_exceptions: true,
    opt_out_useragent_filter: isTest,
  })
  var path = location.pathname
  posthog.register({
    site_section: path.indexOf('/play') === 0 ? 'game' : path.indexOf('/blogs') === 0 ? 'blog' : path === '/' ? 'landing' : 'page',
    is_test: isTest,
  })

  window.bgTrack = function (event, props) {
    try { posthog.capture(event, props || {}) } catch (e) {}
  }

  // Every Play button on the site, with where it was clicked.
  document.addEventListener('click', function (ev) {
    var a = ev.target.closest && ev.target.closest('a[href^="/play"]')
    if (!a) return
    window.bgTrack('play_clicked', {
      from_path: path,
      cta_text: (a.textContent || '').trim().slice(0, 60),
      cta_place: a.closest('header') ? 'header' : a.closest('footer') ? 'footer' : a.closest('aside') ? 'post_end' : a.closest('article') ? 'post_body' : 'page',
    })
  })
})()
