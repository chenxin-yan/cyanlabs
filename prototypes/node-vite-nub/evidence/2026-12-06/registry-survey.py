import json,urllib.request,sys,datetime
pk={'@crustjs/core':'0.5.6','@crustjs/crust':'0.5.6','@crustjs/effect':'0.2.3','@crustjs/extensions':'0.5.6','@crustjs/skills':'0.5.6','@effect/platform-node':'4.1.2','@effect/sql-pg':'4.1.2','@effect/vitest':'4.1.2','@playwright/test':'1.64.1','@sveltejs/adapter-node':'6.0.1','@sveltejs/kit':'3.1.1','@sveltejs/vite-plugin-svelte':'7.3.1','@tanstack/svelte-query':'6.4.1','@types/node':'26.6.6','typescript':'7.0.2','drizzle-kit':'1.0.0-rc.5','drizzle-orm':'1.0.0-rc.5','effect':'4.1.2','svelte':'5.57.3','svelte-check':'4.7.8','@voidzero-dev/vite-plus-core':'1.5.0','vite-plus':'1.5.0','vitest':'5.1.0','pnpm':'12.9.0','vitefu':'1.1.3','@vitest/mocker':'5.1.0'}
now=datetime.datetime.now(datetime.timezone.utc)
for n,cur in pk.items():
    d=json.load(urllib.request.urlopen('https://registry.npmjs.org/'+n.replace('/','%2f')))
    tags=d['dist-tags'];lat=tags['latest'];t=d['time']
    age=(now-datetime.datetime.fromisoformat(t[lat].replace('Z','+00:00'))).total_seconds()/3600
    extra={k:v for k,v in tags.items() if k!='latest' and k in('rc','beta','next','ts6','v6','v26','lts')}
    print(f"{n:32} {cur:12} -> {lat:12} ({t[lat][:10]}, {age:6.0f}h old) {extra}")
