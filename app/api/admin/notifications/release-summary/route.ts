import { NextRequest, NextResponse } from "next/server";
import { authErrorStatus, requireAdmin } from "@/lib/auth/current-user";
import { USER_ROLES } from "@/lib/auth/permissions";
import { buildReleaseAnnouncement, explainEmptyReleaseMatch, explainFilteredReleaseMatch, extractVerifiedChangeItems, inferAffectedRoles, inferReleaseCategory, selectReleaseChanges, RELEASE_CATEGORIES, type ReleaseCategory, type ReleaseCommit } from "@/lib/notifications/release-announcement";
import { listVerifiedVercelProductionDeployments, type VerifiedProductionDeployment } from "@/lib/notifications/vercel-deployments";

type GitHubCommitDetail = { sha?: string; html_url?: string; commit?: { message?: string }; files?: Array<{ filename?: string }> };
type GitHubCommitListItem = { sha?: string };

const jsonHeaders = { "Cache-Control": "no-store", "Content-Type": "application/json" };

export async function GET(request: NextRequest) {
  try {
    await requireAdmin();
    const params = request.nextUrl.searchParams;
    const from = params.get("from") || "";
    const to = params.get("to") || "";
    const rawRoles = params.getAll("role");
    const rawCategory = params.get("category") || "";
    const roles = rawRoles.length ? rawRoles.filter((role): role is (typeof USER_ROLES)[number] => (USER_ROLES as readonly string[]).includes(role)) : null;
    if (rawRoles.length && (!roles?.length || roles.length !== rawRoles.length)) return NextResponse.json({ error: "通知角色选择无效" }, { status: 400, headers: jsonHeaders });
    if (!Object.hasOwn(RELEASE_CATEGORIES, rawCategory)) return NextResponse.json({ error: "请选择有效的公告类型" }, { status: 400, headers: jsonHeaders });
    const isValidDate = (value: string) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
      const date = new Date(`${value}T00:00:00Z`);
      return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
    };
    if (!isValidDate(from) || !isValidDate(to) || from > to) {
      return NextResponse.json({ error: "请选择有效的开始和结束日期" }, { status: 400, headers: jsonHeaders });
    }
    const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
    if (days > 366) return NextResponse.json({ error: "单次发布摘要最多查询 366 天，请缩小日期范围" }, { status: 400, headers: jsonHeaders });

    const githubToken = process.env.GITHUB_TOKEN;
    const repository = process.env.GITHUB_REPOSITORY || "savior168/dtsmart-ai-crmv1.0";
    const vercelToken = process.env.VERCEL_TOKEN;
    const vercelProjectId = process.env.VERCEL_PROJECT_ID || "prj_OdMeIyuLeG6nQSVDv8lZYtpec0Zs";
    const vercelTeamId = process.env.VERCEL_TEAM_ID || "team_Lsmdz5pCNu0aVM6wNJIqr07E";
    const [owner, repo] = repository.split("/");
    if (!owner || !repo || repository.split("/").length !== 2) return NextResponse.json({ error: "GITHUB_REPOSITORY 配置格式应为 owner/repo" }, { status: 500, headers: jsonHeaders });
    if (!githubToken) return NextResponse.json({ error: "缺少服务端 GITHUB_TOKEN，无法读取私有 GitHub 提交记录；请为 Vercel Production 配置具备该仓库读取权限的令牌。" }, { status: 503, headers: jsonHeaders });
    const productionDeployments = await listVerifiedVercelProductionDeployments({ repository, from, to, token: vercelToken, projectId: vercelProjectId, teamId: vercelTeamId });
    const deploymentBySha = new Map<string, VerifiedProductionDeployment>();
    for (const deployment of productionDeployments) {
      if (!deploymentBySha.has(deployment.sha)) deploymentBySha.set(deployment.sha, deployment);
    }
    // A single push may contain several commits while Vercel only deploys the
    // tip. Include its reachable commits from the selected day, not only the
    // SHA printed on each deployment record.
    const latestDeployment = [...deploymentBySha.values()].sort((a, b) => Date.parse(b.deployedAt) - Date.parse(a.deployedAt))[0];
    if (latestDeployment) {
      const since = new Date(`${from}T00:00:00+08:00`).toISOString();
      const until = new Date(new Date(`${to}T00:00:00+08:00`).getTime() + 86_400_000 - 1).toISOString();
      for (let page = 1; page <= 10; page += 1) {
        const url = new URL(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits`);
        for (const [key, value] of Object.entries({ sha: latestDeployment.sha, since, until, per_page: "100", page: String(page) })) url.searchParams.set(key, value);
        const response = await fetch(url, { headers: { Authorization: `Bearer ${githubToken}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" }, cache: "no-store" });
        if (!response.ok) throw new Error(`GitHub 已部署提交历史读取失败（HTTP ${response.status}）`);
        const history = await response.json() as GitHubCommitListItem[];
        if (!Array.isArray(history)) throw new Error("GitHub 已部署提交历史格式无效");
        for (const item of history) if (item.sha && /^[0-9a-f]{40}$/i.test(item.sha) && !deploymentBySha.has(item.sha)) deploymentBySha.set(item.sha, latestDeployment);
        if (history.length < 100) break;
        if (page === 10) throw new Error("所选日期的已部署提交超过 1000 条，无法保证公告完整，请缩小日期范围");
      }
    }
    const deploymentEntries = [...deploymentBySha.entries()];
    const details: Array<Omit<ReleaseCommit, "affectedRoles">> = [];
    // Keep GitHub requests bounded without treating the number of deployments
    // as a limit on the (deduplicated) announcement content.
    for (let offset = 0; offset < deploymentEntries.length; offset += 8) {
      const batch = await Promise.all(deploymentEntries.slice(offset, offset + 8).map(async ([shaKey, deployment]) => {
        const detailResponse = await fetch(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits/${encodeURIComponent(shaKey)}`, { headers: { ...(githubToken ? { Authorization: `Bearer ${githubToken}` } : {}), Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" }, cache: "no-store" });
      if (!detailResponse.ok) throw new Error(detailResponse.status === 404
        ? `GitHub 返回 404：无法访问 ${repository} 的提交 ${shaKey.slice(0, 7)}。请确认 GITHUB_REPOSITORY 正确，并检查 GITHUB_TOKEN 是否有该私有仓库的只读代码权限。`
        : `GitHub 提交详情读取失败（HTTP ${detailResponse.status}）`);
      const detail = await detailResponse.json() as GitHubCommitDetail;
      const sha = (detail.sha || shaKey).slice(0, 7);
      const rawMessage = (detail.commit?.message || "").replace(/\r/g, "");
      const [rawTitle = "", ...rawDetails] = rawMessage.split("\n");
      const message = rawTitle.trim().slice(0, 100) || `提交 ${sha}`;
      const details = rawDetails
        .filter(line => !/^\s*(co-authored-by|signed-off-by|reviewed-by):/i.test(line))
        .join(" ").replace(/\s+/g, " ").trim().slice(0, 220);
      return {
        sha,
        message,
        ...(details ? { details } : {}),
        url: detail.html_url || `https://github.com/${owner}/${repo}/commit/${shaKey}`,
        deployedAt: deployment.deployedAt,
        files: (detail.files || []).map(file => file.filename || "").filter(Boolean),
        deploymentUrl: deployment.deploymentUrl,
        category: inferReleaseCategory(message),
        changeItems: extractVerifiedChangeItems(message, details),
      } satisfies Omit<ReleaseCommit, "affectedRoles">;
      }));
      details.push(...batch);
    }
    const releases: ReleaseCommit[] = details.map(commit => ({ ...commit, affectedRoles: inferAffectedRoles(commit.files) }));
    const extractableCount = selectReleaseChanges(releases, null, "ALL").length;
    const generated = buildReleaseAnnouncement(releases, from, to, roles, rawCategory as ReleaseCategory);
    const matched = selectReleaseChanges(releases, roles, rawCategory as ReleaseCategory);
    if (!matched.length) return NextResponse.json({ error: releases.length ? explainFilteredReleaseMatch(releases, roles, rawCategory as ReleaseCategory) : explainEmptyReleaseMatch(productionDeployments.length, releases.length), deployments_checked: productionDeployments.length, commit_count: releases.length, matched_count: 0 }, { status: 422, headers: jsonHeaders });
    if (generated.content.includes("摘要已按长度限制收敛")) return NextResponse.json({ error: "符合条件的正式发布变更过多，摘要无法完整放入公告。为避免漏报，请缩小日期范围后重新生成。", deployments_checked: productionDeployments.length, commit_count: releases.length, matched_count: matched.length }, { status: 422, headers: jsonHeaders });
    return NextResponse.json({ ...generated, commit_count: releases.length, matched_count: matched.length, deployments_checked: productionDeployments.length, commits: matched.map(({ sha, message, details, category, files, deployedAt, url, deploymentUrl, affectedRoles }) => ({ sha, message, details, category, files, deployedAt, url, deploymentUrl, affectedRoles })), source: `已核对 GitHub 已部署提交及其可达历史与 Vercel 正式部署；${extractableCount}/${releases.length} 条有可核实的业务摘要，其余测试、迁移或说明不明确的提交未自动写入` }, { headers: jsonHeaders });
  } catch (error) {
    const message = error instanceof Error ? error.message : "发布记录读取失败";
    const authStatus = authErrorStatus(message);
    const status = authStatus || (message.startsWith("缺少服务端 VERCEL_TOKEN") ? 503 : /^(GitHub|Vercel) /.test(message) ? 502 : 400);
    return NextResponse.json({ error: message }, { status, headers: jsonHeaders });
  }
}
