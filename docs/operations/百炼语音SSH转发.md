# 百炼语音通过 SSH 转发

语音的一次性接口和实时接口分别使用 HTTP 和 WebSocket；现有大模型代理若只转发 `/compatible-mode/v1/chat/completions`，不能用于语音。以下示例使用中国内地百炼公共服务。模型服务和语音共用当前模型服务 API Key，该密钥必须有目标地域及两个语音模型的权限和额度。

由有公网访问能力的受信主机建立单独的反向隧道（端口应先确认未被占用；不要替换已有大模型隧道）：

```sh
ssh -N -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 \
  -R 127.0.0.1:18445:dashscope.aliyuncs.com:443 root@10.19.16.34
```

这只是前台诊断命令；长期使用应由运维配置受限账号、保活及故障告警。隧道存活期间，在 34 本机已有反向代理的 `server` 内增加以下两个**精确路径**。先在副本检查配置并执行 `nginx -t`，再按该环境的变更流程重新加载代理；不能覆盖现有大模型路由。

```nginx
location = /api/v1/services/aigc/multimodal-generation/generation {
    client_max_body_size 32m; # 20 MB 音频经 base64 编码后会增大
    proxy_request_buffering off; # 避免将音频请求体写入 Nginx 临时文件
    proxy_pass https://127.0.0.1:18445;
    proxy_set_header Host dashscope.aliyuncs.com;
    proxy_ssl_server_name on;
    proxy_ssl_name dashscope.aliyuncs.com;
    proxy_ssl_verify on;
    proxy_ssl_verify_depth 5;
    proxy_ssl_trusted_certificate /etc/pki/tls/certs/ca-bundle.crt;
    proxy_http_version 1.1;
    proxy_set_header Connection "";
    proxy_read_timeout 180s;
    proxy_send_timeout 180s;
}
location = /api-ws/v1/inference {
    proxy_pass https://127.0.0.1:18445;
    proxy_set_header Host dashscope.aliyuncs.com;
    proxy_ssl_server_name on;
    proxy_ssl_name dashscope.aliyuncs.com;
    proxy_ssl_verify on;
    proxy_ssl_verify_depth 5;
    proxy_ssl_trusted_certificate /etc/pki/tls/certs/ca-bundle.crt;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_read_timeout 180s;
    proxy_send_timeout 180s;
    proxy_buffering off;
}
```

证书文件路径按服务器系统调整。代理只能监听 `127.0.0.1`，外部链路必须使用证书校验的 TLS，SSH 出口主机也必须可信；不要向公网开放明文代理或记录认证头和音频。以上 Nginx 路由仅适用于应用与代理运行在同一网络命名空间的情形。

应用部署含本次修改的版本后，将语音服务地址设为 `http://127.0.0.1:8008/api/v1/services/aigc/multimodal-generation/generation`，模型设为 `qwen-audio-3.0-asr-flash`，启用并保存。实时通道自动使用同一代理的 `/api-ws/v1/inference`，模型为 `qwen-audio-3.0-asr-flash-streaming`。为了避免将密钥或音频发送到任意明文地址，实时功能只接受字面量 `127.0.0.1` 的 HTTP 代理，不接受 DNS 别名。测试语音连接只验证一次性接口；还需在接诊页实际验证实时识别、断线和患者切换。

34 环境使用独立的 `rhn-bailian-speech-proxy.service` 和 `/etc/nginx/rhn-speech-proxy.conf`，监听本机 8008，未改动原 18081 大模型代理。SSH 出口当前是开发机上的 `com.rhn.bailian-speech-tunnel` LaunchAgent；它在该用户登录且开发机联网时自动重连，开发机关机、休眠或用户退出登录时不可用。需要长期服务时，应迁移到始终在线的受信出口主机并配置受限账号及监控。
