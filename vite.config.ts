import { defineConfig, loadEnv } from "vite";
import path from "path";
import { execFileSync } from "node:child_process";
import { rm, writeFile } from "node:fs/promises";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";

type AppTarget = "site" | "crm" | "combined";

const PUBLIC_SITE_URL = "https://eletronicaartvideo.com.br";

function figmaAssetResolver() {
  return {
    name: "figma-asset-resolver",
    resolveId(id: string) {
      if (id.startsWith("figma:asset/")) {
        const filename = id.replace("figma:asset/", "");
        return path.resolve(__dirname, "src/assets", filename);
      }
    },
  };
}

function appDocumentMeta(target: AppTarget) {
  const meta = target === "site"
    ? {
        title: "Eletrônica ArtVideo",
        description: "Eletrônica ArtVideo — assistência técnica, serviços e soluções em eletrônica.",
        robots: "index, follow",
        appleTitle: "Eletrônica ArtVideo",
        faviconBase: "",
        manifestHref: "/site.webmanifest",
      }
    : {
        title: "Union World",
        description: "Sistema de gestão Union World.",
        robots: "noindex, nofollow",
        appleTitle: "Union World",
        faviconBase: "/favicon",
        manifestHref: "/favicon/site.webmanifest",
      };

  return {
    name: "app-document-meta",
    transformIndexHtml(html: string) {
      // Keep release metadata in HTML: changing a commit must not invalidate the JS chunk graph.
      const buildSha = process.env.GITHUB_SHA || execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
      return html
        .replace("</head>", `<meta name="union-build-sha" content="${buildSha}" />\n</head>`)
        .replace(/<title>.*?<\/title>/, `<title>${meta.title}</title>`)
        .replace(/<meta name="description" content="[^"]*" \/>/, `<meta name="description" content="${meta.description}" />`)
        .replace(/<meta name="robots" content="[^"]*" \/>/, `<meta name="robots" content="${meta.robots}" />`)
        .replace(/<meta name="apple-mobile-web-app-title" content="[^"]*" \/>/, `<meta name="apple-mobile-web-app-title" content="${meta.appleTitle}" />`)
        .replace(/href="\/favicon\.ico"/, `href="${meta.faviconBase}/favicon.ico"`)
        .replace(/href="\/favicon-32x32\.png"/, `href="${meta.faviconBase}/favicon-32x32.png"`)
        .replace(/href="\/favicon-16x16\.png"/, `href="${meta.faviconBase}/favicon-16x16.png"`)
        .replace(/href="\/apple-touch-icon\.png"/, `href="${meta.faviconBase}/apple-touch-icon.png"`)
        .replace(/href="\/site\.webmanifest"/, `href="${meta.manifestHref}"`);
    },
  };
}

function appDomainMetadata(target: AppTarget) {
  return {
    name: "app-domain-metadata",
    async writeBundle(options: { dir?: string }) {
      const outDir = path.resolve(__dirname, options.dir || "dist");

      if (target === "site") {
        await writeFile(
          path.join(outDir, "robots.txt"),
          "User-agent: *\nAllow: /\n\nSitemap: https://eletronicaartvideo.com.br/sitemap.xml\n",
          "utf8",
        );
        await writeFile(
          path.join(outDir, "sitemap.xml"),
          `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://eletronicaartvideo.com.br/</loc></url>
  <url><loc>https://eletronicaartvideo.com.br/servicos</loc></url>
  <url><loc>https://eletronicaartvideo.com.br/loja</loc></url>
  <url><loc>https://eletronicaartvideo.com.br/sobre</loc></url>
  <url><loc>https://eletronicaartvideo.com.br/contato</loc></url>
  <url><loc>https://eletronicaartvideo.com.br/assistencia</loc></url>
  <url><loc>https://eletronicaartvideo.com.br/orcamento</loc></url>
</urlset>
`,
          "utf8",
        );
        await writeFile(
          path.join(outDir, "site.webmanifest"),
          JSON.stringify({
            name: "Eletrônica ArtVideo",
            short_name: "ArtVideo",
            start_url: "/",
            display: "standalone",
            background_color: "#0d1b2e",
            theme_color: "#0057e7",
            scope: "/",
            icons: [
              { src: "/android-chrome-192x192.png", sizes: "192x192", type: "image/png" },
              { src: "/android-chrome-512x512.png", sizes: "512x512", type: "image/png" },
            ],
          }),
          "utf8",
        );
        return;
      }

      await writeFile(
        path.join(outDir, "robots.txt"),
        "User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /captura\nDisallow: /editar-os-mobile\nDisallow: /checklist-mobile\nDisallow: /assinatura\nDisallow: /verificar-documento\n\nSitemap: https://unionworld.com.br/sitemap.xml\n",
        "utf8",
      );
      await writeFile(
        path.join(outDir, "sitemap.xml"),
        '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://unionworld.com.br/</loc></url></urlset>\n',
        "utf8",
      );
      await rm(path.join(outDir, "site.webmanifest"), { force: true });
    },
  };
}

export default defineConfig(({ mode }) => {
  const isStaging = mode === "crm-staging";
  if (isStaging) {
    const vars = loadEnv(mode, process.cwd(), "VITE_");
    const ref = vars.VITE_UNION_STAGING_PROJECT_ID?.trim() || "";
    const publishable = vars.VITE_UNION_STAGING_PUBLIC_ANON_KEY?.trim() || "";
    if (!/^[a-z0-9]{20}$/.test(ref) || ref === "wmjmtcjpunmzvonlkjcu" || publishable.length < 20) {
      throw new Error("Build de homologação bloqueado: configure Supabase STAGING isolado (sem projeto CRM real).");
    }
  }
  const target: AppTarget = mode === "site"
    ? "site"
    : mode === "crm" || isStaging
      ? "crm"
      : "combined";

  return {
    plugins: [
      figmaAssetResolver(),
      react(),
      tailwindcss(),
      appDocumentMeta(target),
      appDomainMetadata(target),
    ],
    define: {
      __APP_TARGET__: JSON.stringify(target),
      __PUBLIC_SITE_URL__: JSON.stringify(PUBLIC_SITE_URL),
    },
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "./src"),
      },
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes("@tanstack/react-query") || id.includes("@tanstack/query-core")) {
              return "vendor-query";
            }
          },
        },
      },
    },
    assetsInclude: ["**/*.svg", "**/*.csv"],
  };
});
