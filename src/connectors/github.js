import { str, obj } from '../tools/registry.js';

/** GitHub connector (REST API). Needs GITHUB_TOKEN for private repos and any write. */
export function githubTools(token) {
  const gh = async (path, { method = 'GET', body } = {}) => {
    const res = await fetch('https://api.github.com' + path, {
      method, body: body ? JSON.stringify(body) : undefined,
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'jemo-ai', 'x-github-api-version': '2022-11-28', ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
      signal: AbortSignal.timeout(20000),
    });
    const t = await res.text();
    if (!res.ok) throw new Error(`GitHub ${res.status}: ${t.slice(0, 300)}`);
    return t ? JSON.parse(t) : {};
  };
  const repo = str('owner/name');
  return [
    { name: 'github_search_repos', description: 'Search GitHub repositories.', schema: obj({ query: str('Search query') }, ['query']),
      run: async ({ query }) => (await gh(`/search/repositories?per_page=8&q=${encodeURIComponent(query)}`)).items.map((r) => `${r.full_name} ★${r.stargazers_count} — ${r.description || ''}`).join('\n') || 'None' },
    { name: 'github_get_file', description: 'Read a file (or list a directory) from a GitHub repo.', schema: obj({ repo, path: str('File path'), ref: str('Branch/tag/sha') }, ['repo', 'path']),
      async run({ repo, path, ref }) {
        const r = await gh(`/repos/${repo}/contents/${path}${ref ? `?ref=${encodeURIComponent(ref)}` : ''}`);
        if (Array.isArray(r)) return r.map((f) => `${f.type === 'dir' ? '📁' : '📄'} ${f.path}`).join('\n');
        return Buffer.from(r.content, 'base64').toString('utf8').slice(0, 60000);
      } },
    { name: 'github_list_issues', description: 'List issues or pull requests of a repo.', schema: obj({ repo, state: str('open|closed|all'), kind: str('issues|pulls') }, ['repo']),
      run: async ({ repo, state = 'open', kind = 'issues' }) => (await gh(`/repos/${repo}/${kind === 'pulls' ? 'pulls' : 'issues'}?state=${state}&per_page=20`)).map((i) => `#${i.number} [${i.state}] ${i.title} (${i.user?.login})`).join('\n') || 'None' },
    { name: 'github_create_issue', description: 'Open a new issue.', risk: 'high', schema: obj({ repo, title: str('Title'), body: str('Markdown body') }, ['repo', 'title']),
      run: async ({ repo, title, body }) => { const i = await gh(`/repos/${repo}/issues`, { method: 'POST', body: { title, body } }); return `Created #${i.number}: ${i.html_url}`; } },
    { name: 'github_comment', description: 'Comment on an issue or PR.', risk: 'high', schema: obj({ repo, number: { type: 'integer' }, body: str('Comment') }, ['repo', 'number', 'body']),
      run: async ({ repo, number, body }) => (await gh(`/repos/${repo}/issues/${number}/comments`, { method: 'POST', body: { body } })).html_url },
    { name: 'github_put_file', description: 'Create or update a file in a repo with a commit.', risk: 'high',
      schema: obj({ repo, path: str('File path'), content: str('New content'), message: str('Commit message'), branch: str('Branch (default: repo default)') }, ['repo', 'path', 'content', 'message']),
      async run({ repo, path, content, message, branch }) {
        let sha; try { sha = (await gh(`/repos/${repo}/contents/${path}${branch ? `?ref=${branch}` : ''}`)).sha; } catch {}
        const r = await gh(`/repos/${repo}/contents/${path}`, { method: 'PUT', body: { message, content: Buffer.from(content).toString('base64'), sha, branch } });
        return `Committed ${r.commit.sha.slice(0, 7)}: ${r.commit.html_url}`;
      } },
  ];
}
