Stellaris Lewd Playset Builder – Linux beta (18+ only)

NOT TESTED ON LINUX. I do not use Linux and do not understand much of it – this is the Windows app built for Linux, with
the folders and checks Linux needs as far as I know them, hence the name. Please report what works and what does not
(LoversLab support thread).

Start
  tar -xzf Stellaris-Lewd-Playset-Builder-<version>-linux.tar.gz
  cd Stellaris-Lewd-Playset-Builder-<version>-linux
  ./start.sh

  start.sh tries again with --no-sandbox if Electron's sandbox cannot start (Ubuntu 24.04 and others block it for apps
  outside the system). To keep the sandbox instead, once:
    sudo chown root:root chrome-sandbox && sudo chmod 4755 chrome-sandbox

Needed
  - bsdtar, to install mods from LoversLab (zip, rar, 7z): Debian / Ubuntu: sudo apt install libarchive-tools
    Fedora: sudo dnf install bsdtar   Arch: sudo pacman -S libarchive
  - Steam running and logged in, to subscribe to Workshop mods from the app.

Folders
  The app looks for Steam in ~/.local/share/Steam, ~/.steam, the Flatpak and the Snap, and for the Stellaris user folder
  (with "mod" and launcher-v2.sqlite) in ~/.local/share/Paradox Interactive/Stellaris. If it does not find them – for
  example when you play the Windows version through Proton, whose user folder is inside the Proton prefix
  (…/steamapps/compatdata/281990/pfx/drive_c/users/steamuser/Documents/Paradox Interactive/Stellaris) – choose them
  under Game → Choose….

  Native game: use the native app (this one). Game through Proton: the Windows app through Proton writes paths as Wine
  sees them, which fits that game better.

Known limits
  - Paths are compared without case, as on Windows: two mods whose files differ only in case count as one file in the
    merged mod.
  - Removing the app: ./stellaris-lewd-playset-builder --uninstall asks, one kind at a time, whether to remove the
    launcher playsets, merge patches, merged mods and LoversLab mods it made (your own mods and playsets are never
    touched). Then delete the app's folder, and ~/.config/stellaris-lewd-playset-builder for its data.
