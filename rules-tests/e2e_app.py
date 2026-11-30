# Сквозная проверка: настоящее приложение (тестовая копия) + эмуляторы Auth/Firestore с firestore.rules.
# Два аккаунта в двух окнах браузера. Запуск: firebase emulators:exec --project messenger-bankov "python3 e2e_app.py"
import asyncio, json, time, urllib.request
from playwright.async_api import async_playwright

URL = 'http://127.0.0.1:8765/app.html'
PROJECT = 'messenger-bankov'
results = []
def ok(name, cond, extra=''):
    results.append((bool(cond), name, extra)); print(('✓ ' if cond else '✗ ОШИБКА ') + name + (' — ' + str(extra) if extra else ''), flush=True)

def owner_patch(path, fields):
    """Запись в обход правил (как из консоли Firebase) — только для подготовки данных."""
    def val(v):
        if isinstance(v, bool): return {'booleanValue': v}
        if isinstance(v, int): return {'integerValue': str(v)}
        return {'stringValue': str(v)}
    body = json.dumps({'fields': {k: val(v) for k, v in fields.items()}}).encode()
    mask = '&'.join('updateMask.fieldPaths=' + k for k in fields)
    req = urllib.request.Request(f'http://127.0.0.1:8080/v1/projects/{PROJECT}/databases/(default)/documents/{path}?{mask}', data=body, method='PATCH',
                                 headers={'Authorization': 'Bearer owner', 'Content-Type': 'application/json'})
    urllib.request.urlopen(req).read()

async def user(page, name, uname):
    await page.goto(URL)
    await page.wait_for_function("()=>window.__t && window.__t().state.fb")
    err = await page.evaluate("async ([n,u])=>{ const e={textContent:''}; await __t().doRegister(n,u,u+'@test.local','secret123',e,{}); return e.textContent; }", [name, uname])
    if err: print('REGERR', err)
    try: await page.wait_for_function("()=>{const s=__t().state; return s.profile && s.profile.usernameLower && s.firstChatsSnap===false}", timeout=20000)
    except Exception:
        print('DEBUG', await page.evaluate("()=>{const s=__t().state; return JSON.stringify({u:!!s.user, p:s.profile, f:s.firstChatsSnap, t:document.body.innerText.slice(0,300)})}")); raise
    return await page.evaluate("()=>__t().state.user.uid")

DOC = """async ([path])=>{ const {Fs,db}=__t().state.fb; const s=await Fs.getDoc(Fs.doc(db,...path.split('/'))); return s.exists()? JSON.parse(JSON.stringify(s.data())) : null; }"""
async def get(page, path): return await page.evaluate(DOC, [path])
async def stars(page, uid): return (await get(page, 'users/' + uid) or {}).get('stars')

async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch()
        logs = {'A': [], 'B': []}
        pa = await (await br.new_context(viewport={'width': 1200, 'height': 800})).new_page()
        pb = await (await br.new_context(viewport={'width': 1200, 'height': 800})).new_page()
        for k, pg in (('A', pa), ('B', pb)):
            pg.on('console', lambda m, k=k: logs[k].append(m.type + ': ' + m.text))
            pg.on('pageerror', lambda e, k=k: logs[k].append('pageerror: ' + str(e)))
        pa.on('console', lambda m: print('A>', m.text[:300]) if m.type in ('error','warning') else None)
        ua = await user(pa, 'Анна', 'anna_t'); ub = await user(pb, 'Борис', 'boris_t')
        ok('регистрация двух аккаунтов (профиль создан правилами)', ua and ub)
        await pa.wait_for_function("u=>__t().state.users[u]", arg=ub); await pb.wait_for_function("u=>__t().state.users[u]", arg=ua)

        # ежедневный бонус
        await pa.evaluate("()=>__t().claimBonus()"); await pb.evaluate("()=>__t().claimBonus()")
        ok('ежедневный бонус +50 у обоих', await stars(pa, ua) == 150 and await stars(pb, ub) == 150, [await stars(pa, ua), await stars(pb, ub)])

        # подарок
        r = await pa.evaluate("u=>{const t=__t(); return t.sendGift(t.GIFTS.find(g=>g.id==='rose'), t.state.users[u]);}", ub)
        ok('подарить розу Борису (⭐150 → 125)', r is True and await stars(pa, ua) == 125, await stars(pa, ua))

        # свой NFT
        img = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
        rec = await pa.evaluate("img=>__t().mintNFT({name:'Тест', img, pal:0, pat:'stars', sup:2}).then(r=>r&&{id:r.id, gift:r.gift})", img)
        ok('выпустить свой NFT тиражом 2 (⭐125 → 75)', rec and await stars(pa, ua) == 75, rec)

        # маркет: Анна выставляет, Борис покупает
        r = await pa.evaluate("id=>__t().loadGiftsOf(__t().state.user.uid).then(l=>__t().setSale(l.find(x=>x.id===id), 30))", rec['id'])
        ok('выставить NFT на маркет за ⭐30', r is True)
        lot = await pb.evaluate("id=>__t().loadMarket().then(l=>!!l.find(x=>x.id===id))", rec['id'])
        ok('Борис видит лот на витрине', lot)
        await pb.evaluate("id=>__t().loadMarket().then(l=>__t().buyLot(l.find(x=>x.id===id)))", rec['id'])
        await pb.click('#mOk'); await pb.wait_for_timeout(2500)
        g = await get(pb, 'gifts/' + rec['id'])
        sa, sb = await stars(pa, ua), await stars(pb, ub)
        ok('Борис купил NFT: NFT у Бориса, ⭐ Бориса 150 → 120, ⭐ Анны 75 → 105 (продавец получил оплату)', g['to'] == ub and sb == 120 and sa == 105, [g['to'] == ub, sb, sa])

        # отправить NFT обратно, улучшить подарок
        r = await pb.evaluate("([id,u])=>__t().loadGiftsOf(__t().state.user.uid).then(l=>__t().sendOwnedNFT(l.find(x=>x.id===id), __t().state.users[u]))", [rec['id'], ua])
        ok('Борис отправил NFT Анне', r is True and (await get(pb, 'gifts/' + rec['id']))['to'] == ua)
        await pb.evaluate("()=>__t().loadGiftsOf(__t().state.user.uid).then(l=>__t().upgradeGift(l.find(x=>x.gift==='rose')))")
        await pb.wait_for_timeout(1500)
        gl = await pb.evaluate("()=>__t().loadGiftsOf(__t().state.user.uid).then(l=>l.map(x=>x.gift))")
        ok('Борис улучшил розу в коллекционную (⭐120 → 70)', any(x.startswith('up_rose_') for x in gl) and await stars(pb, ub) == 70, [gl, await stars(pb, ub)])

        # бонус Premium за 2 прошедших месяца (данные подготовлены в обход правил)
        now = int(time.time() * 1000)
        owner_patch('users/' + ua, {'premium': True, 'premiumPlan': 'month', 'premiumUntil': now + 10 * 86400000, 'premiumBonusNext': now - 2628000000 - 60000, 'premiumBonusUntil': now + 10 * 86400000})
        await pa.wait_for_timeout(1500)
        before = await stars(pa, ua)
        await pa.evaluate("()=>{const t=__t(); Object.assign(t.state.profile, t.state.users[t.state.user.uid]); return t.checkPremium();}"); await pa.wait_for_timeout(1500)
        after = await stars(pa, ua)
        ok('бонус Premium за 2 месяца начислен двумя шагами (+400…800)', 400 <= after - before <= 800, [before, after])
        owner_patch('users/' + ua, {'premiumUntil': now - 1000, 'premiumBonusUntil': now - 1000})
        await pa.wait_for_timeout(1200)
        await pa.evaluate("()=>{const t=__t(); Object.assign(t.state.profile, t.state.users[t.state.user.uid]); return t.checkPremium();}"); await pa.wait_for_timeout(1200)
        ok('истёкший Premium выключается', (await get(pa, 'users/' + ua)).get('premium') is False)

        # личные сообщения
        await pa.evaluate("u=>__t().openChat(__t().state.users[u])", ub)
        await pa.wait_for_function("()=>__t().state.activeChatId"); cid = await pa.evaluate("()=>__t().state.activeChatId")
        await pa.fill('#msgInput', 'Привет, Борис!'); await pa.evaluate("()=>__t().sendMessage()"); await pa.wait_for_timeout(1200)
        await pb.evaluate("u=>__t().openChat(__t().state.users[u])", ua)
        await pb.wait_for_function("()=>__t().state.msgs.some(m=>m.text==='Привет, Борис!')", timeout=10000)
        ok('сообщение дошло до Бориса', True)
        await pb.evaluate("()=>{const m=__t().state.msgs.find(m=>m.text==='Привет, Борис!'); __t().toggleReaction(m,'🔥');}")
        await pa.wait_for_function("()=>__t().state.msgs.some(m=>m.reactions && Object.values(m.reactions).includes('🔥'))", timeout=10000)
        ok('реакция Бориса видна Анне', True)
        await pa.evaluate("c=>{const m=__t().state.msgs.find(m=>m.text==='Привет, Борис!'); return __t().writeEdit(c,m,'Привет!!');}", cid)
        await pb.wait_for_function("()=>__t().state.msgs.some(m=>m.text==='Привет!!')", timeout=10000)
        ok('Анна изменила своё сообщение', True)
        await pb.evaluate("()=>__t().setPin(__t().state.msgs.find(m=>m.text==='Привет!!'))"); await pb.wait_for_timeout(800)
        ok('закреп в личке', ((await get(pb, 'chats/' + cid)) or {}).get('pinned', {}).get('id'))

        # попытки взлома из консоли Бориса
        hack = """async ([ua,cid])=>{ const {Fs,db}=__t().state.fb, me=__t().state.user.uid, out={};
          const tr = async (k,f)=>{ try{ await f(); out[k]='РАЗРЕШЕНО'; }catch(e){ out[k]=e.code; } };
          await tr('свои ⭐ +100000', ()=>Fs.updateDoc(Fs.doc(db,'users',me),{stars:Fs.increment(100000)}));
          await tr('чужие ⭐ −100', ()=>Fs.updateDoc(Fs.doc(db,'users',ua),{stars:Fs.increment(-100)}));
          await tr('чужое имя', ()=>Fs.updateDoc(Fs.doc(db,'users',ua),{name:'взлом'}));
          const ms = await Fs.getDocs(Fs.collection(db,'chats',cid,'messages')); const hers = ms.docs.find(d=>d.data().senderId===ua);
          await tr('чужое сообщение', ()=>Fs.updateDoc(hers.ref,{text:'взлом'}));
          await tr('удалить чужое сообщение', ()=>Fs.deleteDoc(hers.ref));
          const gs = await Fs.getDocs(Fs.query(Fs.collection(db,'gifts'), Fs.where('to','==',ua)));
          await tr('забрать чужой подарок', ()=>Fs.updateDoc(gs.docs[0].ref,{to:me,from:ua}));
          await tr('бесплатный Premium', ()=>Fs.updateDoc(Fs.doc(db,'users',me),{premium:true}));
          return out; }"""
        h0 = len(logs['B']); out = await pb.evaluate(hack, [ua, cid]); await pb.wait_for_timeout(500); del logs['B'][h0:]
        ok('все попытки взлома отклонены (permission-denied)', all(v == 'permission-denied' for v in out.values()), out)

        # группы и каналы
        await pa.evaluate("u=>__t().createGroup('Тест-группа','🧪',1,[__t().state.users[u]])", ub); await pa.wait_for_timeout(1500)
        gid = await pa.evaluate("()=>__t().state.chats.find(c=>c.title==='Тест-группа').id")
        await pb.wait_for_function("g=>__t().state.chats.some(c=>c.id===g)", arg=gid, timeout=10000)
        ok('группа создана, Борис в ней', True)
        await pa.evaluate("()=>__t().createChannel('Тест-канал','📣',2)"); await pa.wait_for_timeout(1500)
        chid = await pa.evaluate("()=>__t().state.chats.find(c=>c.title==='Тест-канал').id")
        await pa.evaluate("([c,g])=>__t().linkDiscussion(__t().state.chats.find(x=>x.id===c), __t().state.chats.find(x=>x.id===g))", [chid, gid]); await pa.wait_for_timeout(1000)
        ok('группа привязана к каналу как обсуждение', ((await get(pa, 'chats/' + gid)) or {}).get('discussionFor') == chid)
        await pa.evaluate("c=>__t().openChat(__t().state.chats.find(x=>x.id===c))", chid); await pa.wait_for_timeout(1000)
        await pa.fill('#msgInput', 'Первый пост'); await pa.evaluate("()=>__t().sendMessage()"); await pa.wait_for_timeout(1200)
        await pb.evaluate("c=>__t().subscribeChannel(c,true)", chid); await pb.wait_for_timeout(1500)
        ok('Борис подписался на канал', ub in ((await get(pb, 'chats/' + chid)) or {}).get('members', []))
        pid = await pa.evaluate("()=>__t().state.msgs.find(m=>m.text==='Первый пост').id")
        await pb.evaluate("([g,p])=>__t().sendComment(g,p,'Классный пост')", [gid, pid]); await pb.wait_for_timeout(800)
        # третий человек — не в группе-обсуждении, только подписчик
        pc = await (await br.new_context()).new_page(); pc.on('console', lambda m: logs['A'].append('C ' + m.type + ': ' + m.text))
        uc = await user(pc, 'Вера', 'vera_t')
        await pc.evaluate("c=>__t().subscribeChannel(c,true)", chid); await pc.wait_for_timeout(1500)
        r = await pc.evaluate("([g,p])=>__t().sendComment(g,p,'Я не в группе, но подписчица')", [gid, pid])
        cnt = await pc.evaluate("""async ([g,p])=>{ const {Fs,db}=__t().state.fb; const s=await Fs.getDocs(Fs.query(Fs.collection(db,'chats',g,'messages'), Fs.where('postRef','==',p))); return s.size; }""", [gid, pid])
        ok('подписчица без группы-обсуждения комментирует и читает комментарии', r is True and cnt == 2, cnt)
        await pc.evaluate("c=>__t().openChat(__t().state.chats.find(x=>x.id===c))", chid); await pc.wait_for_timeout(1000)
        await pc.evaluate("()=>__t().setChatWallpaper('neon')"); await pc.wait_for_timeout(500)
        ok('подписчица не может сменить обои канала всем (запись не уходит)', ((await get(pc, 'chats/' + chid)) or {}).get('wallpaper', '') == '')

        # отказ правил после входа — не всплывает окно «Нужна настройка Firebase»
        setup = await pb.evaluate("()=>/Нужна настройка Firebase/.test(document.body.innerText)")
        ok('окно «Нужна настройка Firebase» не появлялось', not setup)
        denied = [l for k in logs for l in logs[k] if 'permission' in l.lower() and 'запрещено правилами' not in l]
        perr = [l for k in logs for l in logs[k] if l.startswith('pageerror')]
        ok('в консоли нет неожиданных отказов доступа', not denied, denied[:5])
        ok('в консоли нет ошибок JavaScript', not perr, perr[:5])
        await pa.screenshot(path='e2e-anna.png'); await pb.screenshot(path='e2e-boris.png')
        await br.close()
    bad = [r for r in results if not r[0]]
    print(f'\nИтого: {len(results) - len(bad)} из {len(results)} проверок прошли')
    raise SystemExit(1 if bad else 0)

asyncio.run(main())
