/**
 * PM2 ecosystem for ai-panel-noti
 * ----------------------------------------------------------------
 * Usage:
 *   pm2 start ecosystem.config.js
 *   pm2 restart ai-panel-noti-api
 *   pm2 logs ai-panel-noti-api
 *   pm2 save
 */

module.exports = {
  apps: [
    {
      name: "ai-panel-noti-api",
      script: "server.js",
      cwd: "/home/ec2-user/inno-axon/ai-panel-noti/api",
      instances: 1,
      exec_mode: "fork",
      max_memory_restart: "512M",
      env: {
        NODE_ENV: "production",
        PORT: 3302,
        AWS_REGION: "ap-northeast-2",
      },
      out_file: "/home/ec2-user/.pm2/logs/ai-panel-noti-api-out.log",
      error_file: "/home/ec2-user/.pm2/logs/ai-panel-noti-api-err.log",
      merge_logs: true,
      time: true,
    },
  ],
};
