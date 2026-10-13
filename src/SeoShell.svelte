<script lang="ts">
  import {EXPLORER_HOME_LABEL, FOOTER_CONTRIBUTE_LABEL, FOOTER_LICENSE_LABEL, FOOTER_SOURCE_LABEL, SITE_NAME, SITE_SUBTITLE} from './strings.ts';

  let {children} = $props();
</script>

<header class="seo-header">
  <div class="bar">
    <div><a class="seo-brand" href="/" aria-label="C4 home">{SITE_NAME}</a> <span class="seo-subtitle">{SITE_SUBTITLE}</span></div>
    <nav class="seo-nav" aria-label="Site"><a href="/">{EXPLORER_HOME_LABEL}</a></nav>
  </div>
</header>
<main class="seo-wrap">{@render children()}</main>
<footer class="seo-footer">
  <div class="bar">
    <span>{SITE_NAME} · data in Git · {FOOTER_LICENSE_LABEL}</span>
    <nav aria-label="Project links">
      <a href="https://git.corbet.ch/corbet-web/cccc">{FOOTER_SOURCE_LABEL}</a>
      <a href="https://gitlab.com/corbet-web/cccc">{FOOTER_CONTRIBUTE_LABEL}</a>
    </nav>
  </div>
</footer>
