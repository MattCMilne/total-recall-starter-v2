# Your operator's own computer: a desktop with a real browser, on a screen of its own. You can watch, take over and install apps.
# It has no public address. Your operator comes in through one door, your app through the other. See gate.mjs.
FROM node:22-trixie-slim

RUN apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
        ca-certificates chromium dbus-x11 fonts-dejavu-core fonts-liberation fonts-noto-cjk fonts-noto-color-emoji \
        adwaita-icon-theme curl mousepad procps sudo thunar tigervnc-standalone-server tini util-linux websockify \
        x11-utils x11-xserver-utils xdg-utils xfce4-panel xfce4-settings xfce4-terminal xfdesktop4 xfwm4 \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home --uid 10001 computer \
    && useradd --create-home --uid 10002 gate

# A desktop with windows, a menu and files, and a way for the owner to install apps on it.
COPY desktop/panel.xml /etc/xdg/xfce4/xfconf/xfce-perchannel-xml/xfce4-panel.xml
COPY desktop/mimeapps.list /etc/xdg/mimeapps.list
COPY desktop/chromium-flags /etc/chromium.d/computer
COPY desktop/install-app.desktop /usr/share/applications/install-app.desktop
COPY --chmod=755 desktop/session /usr/local/bin/computer-session
COPY --chmod=755 desktop/install-app /usr/local/bin/install-app
RUN echo 'computer ALL=(root) NOPASSWD: /usr/local/bin/install-app' > /etc/sudoers.d/install-app && chmod 440 /etc/sudoers.d/install-app && visudo -c

# Every website opens. Only the private addresses of the other pieces of your project stay shut.
# Never block chrome:// here: the box under the address bar is such a page, and then it says "This page is blocked" whatever you type.
COPY policy.json /etc/chromium/policies/managed/computer.json
COPY gate.mjs press.js /opt/computer/
COPY --chmod=755 start /usr/local/bin/start-computer

# 9223: the browser, for your operator. 6080: the screen, for you, through your app.
EXPOSE 6080 9223
ENTRYPOINT ["/usr/bin/tini", "-s", "--", "/usr/local/bin/start-computer"]
