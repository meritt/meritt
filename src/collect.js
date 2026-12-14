import { writeFile } from 'node:fs/promises';
import { setTimeout } from 'node:timers/promises';
import profile from '../data/profile.json' with { type: 'json' };

const token = process.env.GITHUB_TOKEN;

if (!token) {
  throw new Error('GITHUB_TOKEN is required');
}

const page = 'pageInfo { hasNextPage endCursor }';
const fields = 'id name owner { login } defaultBranchRef { id }';

const queries = {
  user: `query ($login: String!) {
    user(login: $login) {
      id
      followers { totalCount }
      contributionsCollection { contributionYears }
    }
  }`,

  activity: `query ($login: String!, $from: DateTime!, $to: DateTime!) {
    user(login: $login) {
      contributionsCollection(from: $from, to: $to) {
        totalCommitContributions
        restrictedContributionsCount
        commitContributionsByRepository(maxRepositories: 100) {
          repository { ${fields} isPrivate }
        }
      }
    }
  }`,

  owned: `query ($login: String!, $after: String) {
    user(login: $login) {
      repositories(first: 100, after: $after, ownerAffiliations: OWNER, privacy: PUBLIC) {
        nodes { ${fields} stargazerCount }
        ${page}
      }
    }
  }`,

  history: `query ($owner: String!, $name: String!, $author: ID!, $after: String) {
    repository(owner: $owner, name: $name) {
      defaultBranchRef {
        target {
          ... on Commit {
            history(first: 100, after: $after, author: { id: $author }) {
              nodes { oid additions deletions parents { totalCount } }
              ${page}
            }
          }
        }
      }
    }
  }`
};

const sum = (items, key) => items.reduce((total, item) => total + item[key], 0);

async function send(body) {
  const response = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { authorization: `bearer ${token}` },
    body,
    signal: AbortSignal.timeout(60_000)
  });

  if (!response.ok) {
    throw new Error(`GitHub responded with ${response.status} ${response.statusText}`);
  }

  const { data, errors } = await response.json();

  if (errors) {
    throw new Error(errors.map(({ message }) => message).join('\n'));
  }

  return data;
}

async function request(query, variables) {
  const body = JSON.stringify({ query, variables });

  for (const delay of [2000, 4000, 8000]) {
    try {
      return await send(body);
    } catch {
      await setTimeout(delay);
    }
  }

  return send(body);
}

async function* paginate(query, variables, select) {
  let after = null;

  do {
    const { nodes, pageInfo } = select(await request(query, { ...variables, after }));

    yield* nodes;
    after = pageInfo.hasNextPage ? pageInfo.endCursor : null;
  } while (after);
}

async function activity(login, year) {
  const from = `${year}-01-01T00:00:00Z`;
  const to = `${year}-12-31T23:59:59Z`;
  const { user } = await request(queries.activity, { login, from, to });

  return user.contributionsCollection;
}

function external(years, owned) {
  const own = new Set(owned.map(({ id }) => id));

  const entries = years
    .values()
    .flatMap(year => year.commitContributionsByRepository)
    .map(({ repository }) => repository)
    .filter(({ id, isPrivate }) => !isPrivate && !own.has(id))
    .map(repository => [repository.id, repository]);

  return new Map(entries);
}

async function authored(author, repositories) {
  const select = ({ repository }) => repository.defaultBranchRef.target.history;
  const commits = new Map();

  for (const { name, owner } of repositories) {
    const variables = { owner: owner.login, name, author };

    for await (const commit of paginate(queries.history, variables, select)) {
      if (commit.parents.totalCount < 2) {
        commits.set(commit.oid, commit);
      }
    }
  }

  return commits;
}

async function collect(login) {
  const { user } = await request(queries.user, { login });
  const { contributionYears } = user.contributionsCollection;
  const years = await Array.fromAsync(contributionYears, year => activity(login, year));

  const pages = paginate(queries.owned, { login }, data => data.user.repositories);
  const owned = await Array.fromAsync(pages);
  const contributed = external(years, owned);

  const repositories = Iterator.concat(owned, contributed.values());
  const filled = repositories.filter(({ defaultBranchRef }) => defaultBranchRef);
  const changes = await authored(user.id, filled);

  return {
    repos: owned.length,
    contributed: contributed.size,
    commits: sum(years, 'totalCommitContributions') + sum(years, 'restrictedContributionsCount'),
    stars: sum(owned, 'stargazerCount'),
    followers: user.followers.totalCount,
    added: sum(changes.values(), 'additions'),
    deleted: sum(changes.values(), 'deletions')
  };
}

const stats = await collect(profile.login);
const target = new URL('../data/stats.json', import.meta.url);

await writeFile(target, `${JSON.stringify(stats, null, 2)}\n`);
