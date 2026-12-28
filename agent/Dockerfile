# Your agent: the official Hermes image, plus the settings and skills this program ships with.
# To update Hermes later, change the version on the next line. Your agent's memory is not in here,
# it lives on the volume at /opt/data.
FROM nousresearch/hermes-agent:v1.0.8

# Locked settings. The agent (or a coding AI) cannot switch these off by accident.
COPY --chown=root:root managed/ /etc/hermes/
# Asks you before something is deleted or sent, and puts back what got lost anyway. It sits in the image, so nothing on
# the volume can change it. The undo service keeps its copies in a folder your agent cannot open.
COPY --chown=root:root plugins/ /opt/hermes/plugins/
# Lets your agent run on your own Claude plan with a normal sign-in. The official Nous Research plugin (MIT), version 0.5.12,
# commit f534b5bbc1d2f16037f3a773dd5b8a60e5f82bb0, and the Claude Code it signs in with. Both are fixed: nothing updates itself.
COPY --chown=root:root providers/ /opt/hermes/plugins/model-providers/
# npm 12 skips install scripts unless they are named. This one puts the program itself in place.
RUN npm install -g --prefix /usr/local --no-audit --no-fund --allow-scripts=@anthropic-ai/claude-code @anthropic-ai/claude-code@2.1.358 && /usr/local/bin/claude --version
ENV DISABLE_AUTOUPDATER=1
# One fixed folder on the volume for that sign-in. Hermes signs in with another home folder than it answers with, so
# without this line the sign-in is saved in one place and looked for in the other.
ENV CLAUDE_CONFIG_DIR=/opt/data/claude-login
COPY --chown=root:root --chmod=755 undo/service/ /etc/s6-overlay/s6-rc.d/undo/
COPY --chown=root:root --chmod=755 undo/undo /usr/local/bin/undo
RUN touch /etc/s6-overlay/s6-rc.d/user/contents.d/undo
# Starting points, copied to the volume once. After that they are yours to change.
COPY --chown=root:root seed/ /opt/total-recall/seed/
COPY --chown=root:root skills/ /opt/total-recall/skills/
COPY --chown=root:root --chmod=755 boot/ /etc/cont-init.d/

# The app reaches these two addresses inside your project. Nothing here is open to the internet.
ENV API_SERVER_ENABLED=true \
    API_SERVER_HOST=0.0.0.0 \
    API_SERVER_PORT=8642 \
    HERMES_DASHBOARD=1 \
    HERMES_DASHBOARD_HOST=0.0.0.0 \
    HERMES_DASHBOARD_PORT=9119

CMD ["gateway", "run"]
