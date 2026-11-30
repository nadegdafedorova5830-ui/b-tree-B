# Делает тестовую копию приложения, подключённую к локальным эмуляторам Firebase (в репозиторий не идёт).
import sys
src, dst = sys.argv[1], sys.argv[2]
s = open(src, encoding='utf-8').read()
old = "    state.fb = { app, auth: Au.getAuth(app), db: Fs.getFirestore(app), Au, Fs };\n"
assert s.count(old) == 1
s = s.replace(old, old + "    Au.connectAuthEmulator(state.fb.auth, 'http://127.0.0.1:9099', { disableWarnings:true }); Fs.connectFirestoreEmulator(state.fb.db, '127.0.0.1', 8080);\n")
hook = "\ninit();\n$('#btnPhoto').onclick = openAttachSheet;"
assert s.count(hook) == 1
s = s.replace(hook, "\nwindow.__t = ()=>({ state, GIFTS, doRegister, claimBonus, sendGift, mintNFT, setSale, buyLot, loadMarket, sendOwnedNFT, upgradeGift, loadGiftsOf, openChat, sendMessage, writeEdit, toggleReaction, deleteMsg, createGroup, createChannel, subscribeChannel, linkDiscussion, sendComment, checkPremium, saveProfile, setPin, setChatWallpaper, addMembersToChat, updateChatInfo, openCommentsSheet, fixDiscussion });" + hook)
open(dst, 'w', encoding='utf-8').write(s)
