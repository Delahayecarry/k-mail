import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { execSync } from 'child_process'
import path from 'path'

function git(args: string) {
  try {
    return execSync(`git ${args}`, { cwd: import.meta.dirname, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
  } catch {
    return ''
  }
}

/**
 * 构建信息：部署时打进前端，后台「关于系统」拿它和远程仓库的最新提交比较。
 * 优先读本地 git；没有 .git 时退回各 CI 提供的环境变量（GitHub Actions、Cloudflare Workers Builds / Pages）。
 */
function buildInfo() {
  const sha =
    git('rev-parse HEAD') ||
    process.env.GITHUB_SHA ||
    process.env.WORKERS_CI_COMMIT_SHA ||
    process.env.CF_PAGES_COMMIT_SHA ||
    ''
  return {
    sha,
    commitTime: sha ? git(`show -s --format=%cI ${sha}`) : '',
    buildTime: new Date().toISOString(),
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE')
  const info = buildInfo()
  return {
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'kmail-app-version',
        // 不把每次都变的构建信息编进脚本，否则未改动的管理页分包也会跟着换文件名。
        transformIndexHtml() {
          return [{
            tag: 'meta',
            attrs: {
              name: 'kmail-build',
              content: info.buildTime,
              'data-sha': info.sha,
              'data-commit-time': info.commitTime,
            },
          }]
        },
        generateBundle() {
          this.emitFile({
            type: 'asset',
            fileName: 'app-version.json',
            source: JSON.stringify({ buildTime: info.buildTime }),
          })
        },
      },
    ],
    server: {
      host: true,
      port: 3001,
    },
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, 'src'),
      },
    },
    build: {
      target: 'es2022',
      outDir: env.VITE_OUT_DIR || '../mail-worker/dist',
      emptyOutDir: true,
      rolldownOptions: {
        input: {
          main: path.resolve(import.meta.dirname, 'index.html'),
          // 后台「效果预览」内嵌的登录页
          loginPreview: path.resolve(import.meta.dirname, 'login-preview.html'),
        },
      },
    },
  }
})
