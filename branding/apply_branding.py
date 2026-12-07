"""Aplica os icones verdes e textos da marca Nexus na base em _upstream."""

from __future__ import annotations

import json
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "out"
UPSTREAM = ROOT.parent

FAVICON_SVG = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#0a2214"/>
      <stop offset="100%" stop-color="#030e08"/>
    </linearGradient>
    <linearGradient id="g" x1="12" y1="10" x2="52" y2="54" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#86efac"/>
      <stop offset="50%" stop-color="#22c55e"/>
      <stop offset="100%" stop-color="#15803d"/>
    </linearGradient>
  </defs>
  <rect x="4" y="4" width="56" height="56" rx="14" fill="url(#bg)" stroke="url(#g)" stroke-width="2"/>
  <path d="M21 44V20L43 44V20" stroke="url(#g)" stroke-width="6.5" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M49 13L50.5 16.8L54.3 18.3L50.5 19.8L49 23.6L47.5 19.8L43.7 18.3L47.5 16.8L49 13Z" fill="#bbf7d0"/>
</svg>
"""


def copy_desktop_icons():
    files = [
        "128x128.png",
        "128x128@2x.png",
        "32x32.png",
        "64x64.png",
        "dock.png",
        "icon.ico",
        "icon.png",
        "Square30x30Logo.png",
        "Square44x44Logo.png",
        "Square71x71Logo.png",
        "Square89x89Logo.png",
        "Square107x107Logo.png",
        "Square142x142Logo.png",
        "Square150x150Logo.png",
        "Square284x284Logo.png",
        "Square310x310Logo.png",
        "StoreLogo.png",
    ]
    if (OUT / "icon.icns").exists():
        files.append("icon.icns")

    for channel in ("prod", "dev", "beta"):
        dest_dir = UPSTREAM / "packages" / "desktop" / "icons" / channel
        dest_dir.mkdir(parents=True, exist_ok=True)
        for name in files:
            src = OUT / name
            if src.exists():
                shutil.copy2(src, dest_dir / name)


def copy_web_favicons():
    ui_fav = UPSTREAM / "packages" / "ui" / "src" / "assets" / "favicon"
    app_pub = UPSTREAM / "packages" / "app" / "public"

    mapping = {
        "favicon.ico": "favicon.ico",
        "favicon-v3.ico": "favicon.ico",
        "favicon-96x96.png": "favicon-96x96.png",
        "favicon-96x96-v3.png": "favicon-96x96.png",
        "apple-touch-icon.png": "apple-touch-icon.png",
        "apple-touch-icon-v3.png": "apple-touch-icon.png",
        "web-app-manifest-192x192.png": "web-app-manifest-192x192.png",
        "web-app-manifest-512x512.png": "web-app-manifest-512x512.png",
    }
    for target_dir in (ui_fav, app_pub):
        target_dir.mkdir(parents=True, exist_ok=True)
        for dst_name, src_name in mapping.items():
            shutil.copy2(OUT / src_name, target_dir / dst_name)
        (target_dir / "favicon.svg").write_text(FAVICON_SVG, encoding="utf-8")
        (target_dir / "favicon-v3.svg").write_text(FAVICON_SVG, encoding="utf-8")

    manifest = {
        "name": "Nexus",
        "short_name": "Nexus",
        "icons": [
            {"src": "/web-app-manifest-192x192.png", "sizes": "192x192", "type": "image/png", "purpose": "maskable"},
            {"src": "/web-app-manifest-512x512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable"},
        ],
        "theme_color": "#0a2214",
        "background_color": "#030e08",
        "display": "standalone",
    }
    (ui_fav / "site.webmanifest").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")


def update_i18n():
    en_path = UPSTREAM / "packages" / "app" / "src" / "runtime" / "i18n" / "en.ts"
    br_path = UPSTREAM / "packages" / "app" / "src" / "runtime" / "i18n" / "br.ts"

    en_replacements = [
        ('"voice.assistant": "OpenCode:"', '"voice.assistant": "Nexus:"'),
        ('"dialog.provider.description": "Connect services so OpenCode can use them."', '"dialog.provider.description": "Connect services so Nexus can use them."'),
        ('use {{provider}} models in OpenCode.', 'use {{provider}} models in Nexus.'),
        ('the machine running OpenCode, paste', 'the machine running Nexus, paste'),
        ('"error.page.report.prefix": "Please report this error to the OpenCode team"', '"error.page.report.prefix": "Please report this error on the Nexus GitHub repository"'),
        ('"tips.browse.description": "Let OpenCode work in your browser with your tabs, logins, and extensions."', '"tips.browse.description": "Let Nexus work in your browser with your tabs, logins, and extensions."'),
        ('"settings.about.description": "OpenCode, the open source coding agent"', '"settings.about.description": "Nexus, open source coding agent (based on OpenCode, MIT)"'),
        ('"settings.about.trademark": "OpenCode is a registered trademark of Anomaly Innovations, Inc."', '"settings.about.trademark": "Nexus is built on OpenCode (MIT License)."'),
        ('"settings.about.notices.description": "OpenCode includes the following open source software."', '"settings.about.notices.description": "Nexus includes the following open source software (including OpenCode)."'),
        ('this project throughout OpenCode', 'this project throughout Nexus'),
        ('MCPs available to OpenCode will appear here', 'MCPs available to Nexus will appear here'),
        ('Plugins available to OpenCode will appear here', 'Plugins available to Nexus will appear here'),
        ('Skills available to OpenCode will appear here', 'Skills available to Nexus will appear here'),
        ('Change the display language for OpenCode', 'Change the display language for Nexus'),
        ('Choose whether OpenCode follows the system', 'Choose whether Nexus follows the system'),
        ('Customise how OpenCode is themed.', 'Customise how Nexus is themed.'),
        ('Applies after restarting OpenCode', 'Applies after restarting Nexus'),
        ('Turn off to stop OpenCode, including for the CLI', 'Turn off to stop Nexus, including for the CLI'),
        ('Worktrees created in OpenCode will appear here', 'Worktrees created in Nexus will appear here'),
        ('A link asked OpenCode to open this folder.', 'A link asked Nexus to open this folder.'),
    ]
    text = en_path.read_text(encoding="utf-8")
    for old, new in en_replacements:
        text = text.replace(old, new)
    en_path.write_text(text, encoding="utf-8")

    if br_path.exists():
        br_text = br_path.read_text(encoding="utf-8")
        br_replacements = [
            ('"voice.assistant": "OpenCode:"', '"voice.assistant": "Nexus:"'),
            ('para que o OpenCode possa', 'para que o Nexus possa'),
            ('no OpenCode.', 'no Nexus.'),
            ('executando o OpenCode,', 'executando o Nexus,'),
            ('rodando o OpenCode,', 'rodando o Nexus,'),
            ('Deixe o OpenCode trabalhar', 'Deixe o Nexus trabalhar'),
            ('Permita que o OpenCode trabalhe', 'Permita que o Nexus trabalhe'),
            ('OpenCode, o agente de código aberto', 'Nexus, agente de código aberto (baseado no OpenCode, MIT)'),
            ('OpenCode é uma marca registrada da Anomaly Innovations, Inc.', 'Nexus é baseado no OpenCode (Licença MIT).'),
            ('O OpenCode inclui o seguinte software de código aberto.', 'O Nexus inclui o seguinte software de código aberto (incluindo OpenCode).'),
            ('em todo o OpenCode', 'em todo o Nexus'),
            ('disponíveis para o OpenCode aparecerão aqui', 'disponíveis para o Nexus aparecerão aqui'),
            ('idioma de exibição do OpenCode', 'idioma de exibição do Nexus'),
            ('idioma de exibição para o OpenCode', 'idioma de exibição para o Nexus'),
            ('se o OpenCode segue o tema', 'se o Nexus segue o tema'),
            ('Personalize o tema do OpenCode', 'Personalize o tema do Nexus'),
            ('reiniciar o OpenCode', 'reiniciar o Nexus'),
            ('parar o OpenCode, incluindo a CLI', 'parar o Nexus, incluindo a CLI'),
            ('criadas no OpenCode aparecerão aqui', 'criadas no Nexus aparecerão aqui'),
            ('criados no OpenCode aparecerão aqui', 'criados no Nexus aparecerão aqui'),
            ('pediu ao OpenCode para abrir esta pasta', 'pediu ao Nexus para abrir esta pasta'),
        ]
        for old, new in br_replacements:
            br_text = br_text.replace(old, new)
        br_path.write_text(br_text, encoding="utf-8")


def main():
    copy_desktop_icons()
    copy_web_favicons()
    update_i18n()
    print("Branding Nexus aplicado com sucesso.")


if __name__ == "__main__":
    main()
