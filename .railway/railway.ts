// The whole setup in one file: a database, the app, the agent and its computer, in one Railway project.
// Students never touch this. It exists so the one-click template can be rebuilt exactly, and so an AI can see how it fits.
//   railway link, then: railway config plan    (shows what would change)    railway config apply
// Making the template from it: docs/RAILWAY-TEMPLATE.md
import { defineRailway, github, image, project, service, volume } from 'railway/iac';

const REPO = 'mattcmilne/total-recall-starter-v2';
const secret = (length: number) => ({ generator: `\${{secret(${length}, "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789")}}` });

export default defineRailway(() => {
  const libraryDisk = volume('library-disk');
  const agentDisk = volume('agent-disk');
  const computerDisk = volume('computer-disk');

  // Postgres with search by meaning built in. No public address: only the app can reach it.
  const database = service('Database', {
    source: image('pgvector/pgvector:pg17'),
    env: {
      POSTGRES_USER: 'postgres',
      POSTGRES_PASSWORD: secret(40),
      POSTGRES_DB: 'total_recall',
      PGDATA: '/var/lib/postgresql/data/pgdata',
    },
    volumeMounts: { '/var/lib/postgresql/data': libraryDisk },
  });

  // Your agent's own computer: a real browser on a screen. No public address: your agent has one door, your app the other.
  const computer = service('Computer', {
    source: github(REPO, { rootDirectory: 'computer' }),
    env: {
      COMPUTER_KEY: secret(48),
      RAILWAY_DEPLOYMENT_DRAINING_SECONDS: '30', // time to write your sign-ins to the disk before it stops
    },
    volumeMounts: { '/data': computerDisk },
  });

  const app = service('App', {
    source: github(REPO),
    healthcheck: '/healthz',
    healthcheckTimeout: 300,
    env: {
      OWNER_EMAIL: { description: 'Your email. You sign in with it.', preserveExisting: true },
      OWNER_PASSWORD: { description: 'Choose a password, 10 characters or more. Save it in your password manager now.', preserveExisting: true },
      NODE_ENV: 'production',
      PORT: '3000',
      DATABASE_URL: `postgres://postgres:${database.env.POSTGRES_PASSWORD}@${database.env.RAILWAY_PRIVATE_DOMAIN}:5432/total_recall`,
      DATABASE_SSL: 'off', // it never leaves your private network
      AGENT_KEY: secret(48),
      APP_SECRET: secret(48),
      HERMES_API_URL: 'http://${{Agent.RAILWAY_PRIVATE_DOMAIN}}:8642',
      HERMES_API_KEY: '${{Agent.API_SERVER_KEY}}',
      HERMES_ADMIN_URL: 'http://${{Agent.RAILWAY_PRIVATE_DOMAIN}}:9119',
      HERMES_ADMIN_TOKEN: '${{Agent.HERMES_DASHBOARD_SESSION_TOKEN}}',
      COMPUTER_URL: `http://${computer.env.RAILWAY_PRIVATE_DOMAIN}:6080`,
      COMPUTER_KEY: computer.env.COMPUTER_KEY, // your agent never gets this one
    },
  });

  // Your agent. No public address either: the app and your phone are the only ways in.
  const agent = service('Agent', {
    source: github(REPO, { rootDirectory: 'agent' }),
    env: {
      API_SERVER_KEY: secret(48),
      HERMES_DASHBOARD_SESSION_TOKEN: secret(48),
      AGENT_KEY: app.env.AGENT_KEY,
      TR_APP_URL: `http://${app.env.RAILWAY_PRIVATE_DOMAIN}:3000`,
      BROWSER_CDP_URL: `http://${computer.env.RAILWAY_PRIVATE_DOMAIN}:9223`,
    },
    volumeMounts: { '/opt/data': agentDisk },
  });

  return project('Total Recall', { resources: [libraryDisk, agentDisk, computerDisk, database, computer, app, agent] });
});
