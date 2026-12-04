"""Reproducible GitHub discovery, including zero-star projects; never runs repo code.

Usage: python scripts/search_github.py [OUTPUT_JSON]
Uses unauthenticated REST search with bounded requests. Records failures as well
as successful queries; stars are metadata, never a suitability threshold.
"""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import json
from pathlib import Path
import sys
import urllib.parse
import urllib.request

QUERIES = [
    'chrome extension capture stars:0',
    'network recorder extension stars:0',
    'OPFS explorer',
    'WebGL capture',
    'website downloader browser extension',
    'web archive recorder',
    'browser network streaming capture',
    'shadow DOM recorder',
    'website source capture stars:0',
]
TARGETED = [
    'chrome debugger recorder stars:0',
    'website reconstruction extension',
    'offline website extension language:TypeScript',
    'OPFS extension stars:0',
    'canvas recorder browser',
    'source-map capture extension',
    'webrecorder archive',
    'Spector WebGL',
    'Chrome shadow capture',
]
DEEP = [
    'browser extension runtime state capture',
    'chrome devtools event listeners export',
    'webgpu capture',
    'webgl shader capture extension',
    'service worker network capture extension',
    'storage buckets explorer',
    'blob capture extension stars:0',
    'website cloning capture extension stars:0',
    'website archive browser extension stars:0',
]
GAPS = [
    '"runtime state" "extension" in:readme stars:0 language:JavaScript',
    '"getEventListeners" "capture" in:readme',
    '"website" "capture" "storage" in:description',
    '"capture" "WebGL" in:description stars:0',
    '"reconstruct" "website" "extension" in:readme stars:0',
    '"service worker" "debugger" "capture" in:readme stars:0',
    '"network" "recorder" "extension" in:name,description stars:0',
    'webgpu_inspector',
    '"storageBuckets" "explorer" in:readme',
]


def search(query):
    url = 'https://api.github.com/search/repositories?' + urllib.parse.urlencode({
        'q': query, 'sort': 'updated', 'per_page': 40,
    })
    row = {'query': query, 'url': url, 'fetchedAt': datetime.now(timezone.utc).isoformat()}
    try:
        req = urllib.request.Request(url, headers={'User-Agent': 'catcher-research', 'Accept': 'application/vnd.github+json'})
        with urllib.request.urlopen(req, timeout=40) as response:
            data = json.load(response)
        row.update(total=data['total_count'], incomplete=data.get('incomplete_results'), repositories=[{
            'repository': x['full_name'], 'url': x['html_url'], 'description': x['description'],
            'stars': x['stargazers_count'], 'updated': x['pushed_at'], 'archived': x['archived'],
            'license': (x.get('license') or {}).get('spdx_id'), 'defaultBranch': x['default_branch'],
        } for x in data['items']])
    except Exception as error:
        row['error'] = str(error)
    return row


if __name__ == '__main__':
    queries = GAPS if '--gaps' in sys.argv else DEEP if '--deep' in sys.argv else TARGETED if '--targeted' in sys.argv else QUERIES
    with ThreadPoolExecutor(max_workers=3) as pool:
        rows = list(pool.map(search, queries))
    output = Path(next((arg for arg in sys.argv[1:] if not arg.startswith('--')), 'docs/github-discovery.json'))
    if output.exists():
        previous = json.loads(output.read_text(encoding='utf-8')).get('queries', [])
        replaced = {row['query'] for row in rows if 'error' not in row}
        rows = [row for row in previous if row['query'] not in replaced] + rows
    repos = {x['repository']: x for row in rows for x in row.get('repositories', [])}
    result = {'method': 'GitHub REST repository search; sorted by update time; no minimum stars. Search metadata is discovery, not source review. Results are capped at 40 per query; GitHub search is not exhaustive.',
              'queries': rows, 'uniqueRepositories': len(repos), 'zeroStarRepositories': sum(x['stars'] == 0 for x in repos.values())}
    output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    for row in rows:
        print(row['query'], ':', row.get('error', str(row.get('total')) + ' matches'))
        for repo in row.get('repositories', [])[:6]:
            print(' ', repo['repository'], repo['stars'], (repo['description'] or '')[:120])
    print(f'{len(repos)} unique candidates, {result["zeroStarRepositories"]} with zero stars. Saved {output}')
