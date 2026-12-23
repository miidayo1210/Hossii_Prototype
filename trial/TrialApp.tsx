import { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import QRCode from 'react-qr-code';
import { AuthProvider } from '../src/core/contexts/AuthContext';
import { SelectedCommunityProvider } from '../src/core/contexts/SelectedCommunityContext';
import { AdminNavigationProvider } from '../src/core/contexts/AdminNavigationContext';
import { DisplayPrefsProvider } from '../src/core/contexts/DisplayPrefsContext';
import { HossiiProvider } from '../src/core/hooks/HossiiStoreProvider';
import { HossiiContext, useHossiiStore } from '../src/core/hooks/useHossiiStore';
import { SpacePaneProvider } from '../src/core/hooks/SpacePaneProvider';
import { GuestEntryScreen } from '../src/components/Auth/GuestEntryScreen';
import { SpaceScreen, type SpaceScreenHandle } from '../src/components/SpaceScreen/SpaceScreen';
import { createBubblePositionFromId } from '../src/core/utils/bubblePosition';
import { emitPostFailure } from '../src/core/utils/postFeedback';
import { room, prompt, type Row, type Snapshot, type Action, type RoomTransport } from './room';
import type { AddHossiiInput, Hossii, EmotionKey } from '../src/core/types';
import { HOSSII_IDLE } from '../src/core/assets/hossiiIdle';
import './trial.css';

const spaces=[room];
const names:Record<EmotionKey,string>={wow:'Wow',joy:'うれしい',empathy:'刺さった',fun:'楽しい',laugh:'笑った',moved:'ぐっときた',think:'気になる',inspire:'閃いた'};
function randomId(){return Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('')}
function download(posts:Row[]){
  const text=['Hossii 今日の発見',prompt,'',...posts.filter(p=>p.mine).map(p=>
    new Date(p.createdAt).toLocaleString('ja-JP')+'  '+(p.emotion?names[p.emotion]:'')+'\n'+p.message+'\n♡ '+p.likeCount+'\n')].join('\n');
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'}));
  link.download='Hossii_わたしの発見.txt'; link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),1000);
}
type TrialProps = { token:string; localRoom?: RoomTransport };

function Room({token,localRoom}:TrialProps){
  const store=useHossiiStore();
  const [client]=useState(()=>{const k='trial.client';const id=sessionStorage.getItem(k)||randomId();sessionStorage.setItem(k,id);return id});
  const [name,setName]=useState('');
  const [entered,setEntered]=useState(false);
  const [sheet,setSheet]=useState<'invite'|'read'|null>(null);
  const [snapshot,setSnapshot]=useState<Snapshot>();
  const [offline,setOffline]=useState(false);
  const [error,setError]=useState('');
  const screen=useRef<SpaceScreenHandle>(null);
  const pending=useRef<{text:string,nonce:string}|null>(null);
  const request=useCallback(async(action:Action):Promise<Snapshot>=>{
    if(localRoom) return localRoom(action);
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),5500);
    try{
      const response=await fetch('/session',{method:'POST',signal:controller.signal,headers:{
        'Content-Type':'application/json','X-Room':token,'X-Participant':client},body:JSON.stringify(action)});
      if(!response.ok)throw new Error(String(response.status));
      return await response.json();
    } finally{clearTimeout(timer)}
  },[client,token,localRoom]);
  const exchange=useCallback(async(action:Action)=>{
    const data=await request(action);
    setSnapshot(old=>old && old.rev>=data.rev?old:data);
    setOffline(false);
    return data;
  },[request]);
  useEffect(()=>{
    let ended=false;let timer:number;
    async function sync(){
      try{await exchange({op:'read'})}catch{if(!ended)setOffline(true)}
      if(!ended)timer=window.setTimeout(sync,1600);
    }
    if(token)void sync();
    return ()=>{ended=true;window.clearTimeout(timer)};
  },[exchange,token]);
  const hossiis=useMemo<Hossii[]>(()=> (snapshot?.posts??[]).map(p=>{
    const pos=createBubblePositionFromId(p.id);
    return {id:p.id,spaceId:room.id,spacePaneId:null,authorName:p.authorName,createdAt:new Date(p.createdAt),
      message:p.message,emotion:p.emotion,likeCount:p.likeCount,likedByMe:p.liked,postKind:'bubble',origin:'manual',
      bubbleColor:p.bubbleColor,positionX:p.positionX??pos.x,positionY:p.positionY??pos.y,
      isPositionFixed:p.positionX!=null};
  }),[snapshot]);
  const add=useCallback(async(input:AddHossiiInput)=>{
    const draft={message:input.message?.trim()??'',authorName:name||'案内人',emotion:input.emotion,bubbleColor:input.bubbleColor,
      positionX:input.positionX,positionY:input.positionY};
    const text=JSON.stringify(draft);
    if(pending.current?.text!==text)pending.current={text,nonce:randomId()};
    try{
      await exchange({...draft,op:'post',nonce:pending.current.nonce});
      pending.current=null;
      return true;
    }catch(err){
      const message=typeof err==='object' && err!==null && 'message' in err && err.message==='429'
        ? 'この会場は投稿の上限に達しました。入力は残っています。'
        : '送信を確認できません。入力を残しました。接続後にもう一度押してね。';
      emitPostFailure({message});
      return false;
    }
  },[exchange,name]);
  const like=useCallback(async(id:string)=>{
    const item=(await exchange({op:'like',id})).posts.find(r=>r.id===id);
    if(!item)throw new Error('投稿が見つかりません');
    return {likeCount:item.likeCount,liked:item.liked};
  },[exchange]);
  const value=useMemo(()=>({...store,state:{...store.state,spaces,hossiis,activeSpaceId:room.id,
    spaceNicknames:name?{[room.id]:name}:{}},getActiveSpace:()=>room,getActiveSpaceHossiis:()=>hossiis,
    getHossiisForQueryKey:()=>hossiis,addHossii:add,getActiveNickname:()=>name,
    setSpaceNickname:(_id:string,next:string)=>setName(next.trim())}),[store,hossiis,add,name]);
  const invitation=snapshot?.invitation;
  const showInvite=Boolean(invitation&&(!entered||sheet==='invite'));
  const posts=snapshot?.posts??[];
  const own = posts.some(p=>p.mine);
  const others = posts.some(p=>!p.mine);
  const hint = !own ? '下の「＋ ひとこと・気持ち」から置いてね'
    : others && !posts.some(p=>!p.mine && p.liked) ? '「みんなの発見」から相手に ♡ を送れるよ' : '';
  const failure='つながりません。主催者のMacと同じWi-Fiで、今回のQRを読み直してください。';
  if(!snapshot)return <main className="ht-wait" role="status">{offline||!token?failure:'Hossii を開いています…'}</main>;
  if(showInvite && invitation)return <main className="ht-host">
    <section><div className="ht-label">✦ Hossii ／ 今日の発見</div>
    <h1>今日、ふと<br/>足を止めたものは？</h1>
    <p>帰り道の光、誰かのひとこと。<br/>言葉になる前の気持ちも、ここへ。</p>
    <div className="ht-code">
    {snapshot.lan?<><QRCode value={invitation} size={210} level="M" title="参加用QRコード"/><strong>同じ Wi-Fi で読み取る</strong></>:<strong>このMacだけで練習中</strong>}
    <a href={invitation} target="_blank" rel="noreferrer noopener">参加画面を別タブで開く ↗</a>
    </div>
    <p className="ht-note">ゲストで参加 → 仮名を決める → 気持ちを置く<br/>この場で見せてもいいことだけ。終了時にサーバーの記録は消えます。</p>
    <button onClick={()=>{setSheet(null);setEntered(true)}}>{entered?'会場に戻る':'会場のスクリーンを開く'} →</button>
    {offline&&<p role="alert">{failure}</p>}</section>
    <img src={HOSSII_IDLE.smile} alt="" /></main>;
  return <HossiiContext.Provider value={value}><SpacePaneProvider>
    {!entered ? <GuestEntryScreen spaceId={room.id} onEnterAsGuest={()=>setEntered(true)}/> :
    <><SpaceScreen embeddedTrial ref={screen} onGuestLike={like}/>
    <div className="ht-prompt">{prompt}</div>
    {!invitation && hint && <div className="ht-hint">{hint}</div>}
    <nav className="ht-menu" aria-label="今日の発見">
      <button onClick={()=>{setError('');setSheet('read')}}>みんなの発見 {posts.length}</button>
      {invitation?<button onClick={()=>setSheet('invite')}>参加案内</button>:
      <button className="ht-post" onClick={()=>screen.current?.openQuickPost()}>＋ ひとこと・気持ち</button>}
    </nav>
    {offline&&<p className="ht-lost" role="alert">再接続中です。入力したまま待ってね。</p>}
    {sheet==='read'&&<div className="ht-back"><section role="dialog" aria-modal="true" aria-label="みんなの発見" className="ht-sheet">
      <div className="ht-row"><span className="ht-label">✦ Hossii</span><button onClick={()=>setSheet(null)}>閉じる</button></div>
      <h2>{prompt}</h2>
      {posts.length===0&&<p>まだ誰も置いていません。<br/>気持ちひとつからでも大丈夫。</p>}
      {own&&<button onClick={()=>download(posts)}>自分の投稿を保存 ↓</button>}
      {error&&<p role="alert">{error}</p>}
      {[...posts].reverse().map(p=><article key={p.id}>
        <small>{p.authorName} {p.emotion?names[p.emotion]:''}</small>
        <p>{p.message}</p><div className="ht-row">
        <button aria-pressed={p.liked} onClick={()=>void like(p.id).catch(()=>setError('反応を送れませんでした。'))}>{p.liked?'♥':'♡'} {p.likeCount}</button>
        {(p.mine||invitation)&&<button onClick={()=>{if(confirm('この投稿を全員の画面から取り消しますか？')) void exchange({op:'remove',id:p.id}).catch(()=>setError('取り消せませんでした。'))}}>取り消す</button>}
        </div></article>)}
    </section></div>}
    </>}
  </SpacePaneProvider></HossiiContext.Provider>
}
export function TrialApp(props:TrialProps){
  return <AuthProvider><SelectedCommunityProvider><AdminNavigationProvider><DisplayPrefsProvider><HossiiProvider>
    <Room {...props}/>
  </HossiiProvider></DisplayPrefsProvider></AdminNavigationProvider></SelectedCommunityProvider></AuthProvider>;
}
