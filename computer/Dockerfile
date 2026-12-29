# Your operator's own computer: a real browser on a screen of its own. Your operator works in it, and you can watch or take over.
# It has no public address. Your operator comes in through one door, your app through the other. See gate.mjs.
FROM node:22-trixie-slim

RUN apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
        ca-certificates chromium dbus-x11 fonts-dejavu-core fonts-liberation fonts-noto-cjk fonts-noto-color-emoji \
        openbox procps tigervnc-standalone-server tini util-linux websockify x11-utils x11-xserver-utils \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home --uid 10001 computer \
    && useradd --create-home --uid 10002 gate

# No title bar on the window, so no minimize or close either (see start).
RUN sed -i 's|</applications>|<application class="*"><decor>no</decor></application></applications>|' /etc/xdg/openbox/rc.xml && grep -q '<decor>no</decor></application></applications>' /etc/xdg/openbox/rc.xml

# What the browser may not open: files of this box, its own settings, and the other pieces of your project.
COPY policy.json /etc/chromium/policies/managed/computer.json
COPY gate.mjs press.js /opt/computer/
COPY --chmod=755 start /usr/local/bin/start-computer

# 9223: the browser, for your operator. 6080: the screen, for you, through your app.
EXPOSE 6080 9223
ENTRYPOINT ["/usr/bin/tini", "-s", "--", "/usr/local/bin/start-computer"]
