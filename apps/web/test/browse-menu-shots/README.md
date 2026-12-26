# Browse drawer shortcuts and phone links, screenshots (not part of CI)

Renders the real Browse drawer and side menu (Menus PR 3.3): `published` (an admin's shortcuts, one of
them an outside link, and a left menu whose links end the drawer on a phone) and `default` (no menus
read: the usual shortcut and links), at 1280 and 390 px, and `category` (the second
level, titled with a category's name) at 320, 375, 450 and 1280 px. Run from `apps/web` (paths as in
`test/site-logo-shots`):

    VITE_PATH=<vite folder> PLAYWRIGHT_PATH=<playwright folder> SHARP_PATH=<sharp folder> \
      CHROME=/usr/bin/google-chrome node test/browse-menu-shots/run.mjs <out-dir>
