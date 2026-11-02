FROM server-resource-planner:4.3.0 AS node
FROM mysql:8
COPY --from=node /opt/node24 /opt/node24
COPY java /opt/java
COPY apache-maven-3.9.11 /opt/maven
ENV JAVA_HOME=/opt/java PATH=/opt/java/bin:/opt/maven/bin:/opt/node24/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
WORKDIR /workspace
COPY git-core /opt/git-core
COPY gitlibs /opt/gitlibs
RUN mv /opt/git-core/git-remote-http /opt/git-core/git-remote-http.bin && ln -sf /opt/git-core/git /usr/local/bin/git
ENV GIT_EXEC_PATH=/opt/git-core GIT_TEMPLATE_DIR=/tmp/empty-git-template
RUN mkdir -p /tmp/empty-git-template
COPY git-remote-http-wrapper /opt/git-core/git-remote-http
COPY diff /usr/local/bin/diff
# actions/upload-artifact v3.2.1; see shared-demo-release.md for pinned source and checksum.
COPY upload-artifact /opt/rhn-upload-artifact
COPY flock /usr/local/bin/flock
COPY sqlite3.bin /opt/rhn-tools/sqlite3.bin
COPY sqlite-libs /opt/sqlite-libs
COPY sqlite3-wrapper /usr/local/bin/sqlite3
