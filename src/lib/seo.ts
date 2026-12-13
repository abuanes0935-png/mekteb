import { useEffect } from 'react';

export interface SeoConfig {
  title: string;
  description: string;
  path?: string;
  robots?: string;
  schema?: Record<string, unknown> | Array<Record<string, unknown>>;
}

function upsertMeta(attr: 'name' | 'property', key: string, content: string): void {
  if (typeof document === 'undefined') return;
  let el = document.head.querySelector(`meta[${attr}="${key}"]`) as HTMLMetaElement | null;
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function upsertCanonical(href: string): void {
  if (typeof document === 'undefined') return;
  let link = document.head.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
  if (!link) {
    link = document.createElement('link');
    link.setAttribute('rel', 'canonical');
    document.head.appendChild(link);
  }
  link.setAttribute('href', href);
}

export function usePageSeo(cfg: SeoConfig): void {
  const schemaJson = cfg.schema ? JSON.stringify(cfg.schema) : '';

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const cleanPath = cfg.path ?? window.location.pathname;
    const canonicalUrl = `${window.location.origin}${cleanPath.startsWith('/') ? cleanPath : `/${cleanPath}`}`;

    document.title = cfg.title;
    upsertMeta('name', 'description', cfg.description);
    if (cfg.robots) {
      upsertMeta('name', 'robots', cfg.robots);
    } else {
      upsertMeta('name', 'robots', 'index, follow, max-image-preview:large, max-snippet:-1');
    }
    upsertMeta('property', 'og:title', cfg.title);
    upsertMeta('property', 'og:description', cfg.description);
    upsertMeta('property', 'og:url', canonicalUrl);
    upsertMeta('name', 'twitter:title', cfg.title);
    upsertMeta('name', 'twitter:description', cfg.description);
    upsertCanonical(canonicalUrl);

    if (schemaJson) {
      let script = document.getElementById('alfewz-jsonld') as HTMLScriptElement | null;
      if (!script) {
        script = document.createElement('script');
        script.id = 'alfewz-jsonld';
        script.type = 'application/ld+json';
        document.head.appendChild(script);
      }
      script.textContent = schemaJson;
    }
  }, [cfg.title, cfg.description, cfg.path, cfg.robots, schemaJson]);
}
