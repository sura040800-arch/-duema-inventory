/* Cloud sharing client for Duel Masters Inventory.
   Requires Supabase anonymous sign-in enabled and share-schema.sql applied. */
(()=> {
  const KEY='duema_share_config_v1';
  let client=null, groupId=null, channel=null, timer=null, applying=false, writing=false, revision=0, dirty=false, conflictLocked=false;
  const $=id=>document.getElementById(id);
  const status=(s)=>{const el=$('shareStatus');if(el)el.textContent=s;};
  const config=()=>{try{return JSON.parse(localStorage.getItem(KEY)||'{}')}catch{return {}}};
  const saveConfig=v=>localStorage.setItem(KEY,JSON.stringify(v));
  const adapter=()=>window.DuemaData;
  const snapshot=()=>adapter()?.get?.()||null;
  const apply=p=>{if(!p||!adapter()?.set)return;applying=true;try{adapter().set(p)}finally{applying=false}};
  async function connect(){
    const c=config();
    if(!c.url||!c.key)throw new Error('Supabase URL と anon key を入力してください');
    if(!window.supabase?.createClient)throw new Error('共有ライブラリを読み込めません。ページを再読み込みしてください');
    client=window.supabase.createClient(c.url,c.key);
    const {data,error}=await client.auth.getSession();if(error)throw error;
    if(!data.session){const a=await client.auth.signInAnonymously();if(a.error)throw a.error;}
    return client;
  }
  async function loadGroup(id){
    const {data,error}=await client.from('dm_shared_collections').select('payload,revision').eq('group_id',id).single();
    if(error)throw error;revision=data.revision||1;return data.payload;
  }
  function subscribe(id){
    if(channel)client.removeChannel(channel);
    channel=client.channel('dm-share-'+id).on('postgres_changes',{event:'UPDATE',schema:'public',table:'dm_shared_collections',filter:'group_id=eq.'+id},p=>{
      if(applying||conflictLocked)return;
      const next=p.new;if(next&&next.payload){
        const local=snapshot();
        if(local&&JSON.stringify(local)===JSON.stringify(next.payload)){revision=next.revision||revision;status('共有中・同期済み');return;}
        // Preserve pending local edits; never blindly resend a stale full snapshot over newer cloud data.
        if(timer!==null||writing||dirty){preserveConflict(local,next.payload,next.revision,'他の端末で先に更新されました');return;}
        revision=next.revision||revision;apply(next.payload);status('共有中・同期済み');
      }
    }).subscribe();
  }
  async function write(){
    if(!client||!groupId||applying||writing)return;
    writing=true;
    try{
      // Keep local edits; a stale realtime event must never roll back the deck.
      for(let attempt=0;attempt<3;attempt++){
        const payload=snapshot();if(!payload)return;
        const {data,error}=await client.from('dm_shared_collections').update({payload,revision:revision+1,updated_at:new Date().toISOString()}).eq('group_id',groupId).eq('revision',revision).select('revision').maybeSingle();
        if(error)throw error;
        if(data){revision=data.revision;dirty=false;if(!conflictLocked){try{localStorage.removeItem('duema_share_conflict_'+groupId)}catch(e){}}return;}
        const latest=await client.from('dm_shared_collections').select('revision').eq('group_id',groupId).single();
        if(latest.error)throw latest.error;
        const remote=await client.from('dm_shared_collections').select('payload,revision').eq('group_id',groupId).single();
        if(remote.error)throw remote.error;
        preserveConflict(payload,remote.data.payload,remote.data.revision,'他の端末の変更と競合しました');
        return;
      }
      dirty=true;throw new Error('共有更新が競合しています。ローカル変更は保護されています');
    }finally{writing=false;if(dirty)queue();}
  }
  function preserveConflict(localPayload,remotePayload,remoteRevision,reason){
    try{
      const key='duema_share_conflict_'+(groupId||'unknown');
      const record={savedAt:new Date().toISOString(),reason,localPayload,remotePayload,remoteRevision:remoteRevision||revision};
      localStorage.setItem(key,JSON.stringify(record));
    }catch(e){console.error('共有競合バックアップの保存に失敗:',e)}
    if(timer!==null){clearTimeout(timer);timer=null;}
    dirty=false;conflictLocked=true;revision=remoteRevision||revision;
    status('同期競合：この端末の変更は競合バックアップに保護しました。上書きせず同期を停止しています');
  }
  function conflictKey(){return 'duema_share_conflict_'+(groupId||'unknown')}
  function getConflict(){try{return JSON.parse(localStorage.getItem(conflictKey())||'null')}catch{return null}}
  function resolveConflict(choice){
    const record=getConflict();if(!record)return status('競合バックアップはありません');
    if(choice==='local'){
      if(!record.localPayload)return status('この端末側のバックアップがありません');
      if(!confirm('この端末側の変更を共有データへ反映します。相手側の最新データを上書きする可能性があります。続けますか？'))return;
      apply(record.localPayload);revision=record.remoteRevision||revision;conflictLocked=false;queue();status('この端末側の変更を共有先へ反映しています…');return;
    }
    if(choice==='remote'){
      if(!record.remotePayload)return status('共有先の最新データがありません');
      if(!confirm('共有先の最新データでこの端末を置き換えます。競合バックアップは削除されます。続けますか？'))return;
      revision=record.remoteRevision||revision;apply(record.remotePayload);try{localStorage.removeItem(conflictKey())}catch(e){}conflictLocked=false;status('共有先の最新データに戻しました');return;
    }
  }
  function queue(){
    if(!client||!groupId||applying||conflictLocked)return;
    dirty=true;clearTimeout(timer);
    timer=setTimeout(()=>{timer=null;write().then(()=>{if(!dirty)status('共有中・同期済み')}).catch(e=>status('同期エラー：'+e.message))},350);
  }
  async function start(mode){
    status('接続中…');await connect();
    if(mode==='create'){
      const {data,error}=await client.rpc('dm_create_share_group');if(error)throw error;
      groupId=data[0].group_id;const code=data[0].invite_code;
      saveConfig({...config(),groupId});await loadGroup(groupId);await write();subscribe(groupId);
      $('shareInviteCode').textContent=code;$('shareInviteBox').classList.remove('hidden');
      status('共有グループを作成しました。招待コードを兄弟に伝えてください。');
    } else {
      const code=$('shareJoinCode').value.trim().toUpperCase();if(!code)throw new Error('招待コードを入力してください');
      const {data,error}=await client.rpc('dm_join_share_group',{p_invite_code:code});if(error)throw error;
      groupId=data;saveConfig({...config(),groupId});
      const payload=await loadGroup(groupId);
      if(!confirm('共有グループのデータで、この端末のカード枚数・お気に入り・デッキを置き換えます。事前に現在のデータをバックアップしましたか？')){
        await client.rpc('dm_leave_share_group',{p_group_id:groupId});saveConfig({...config(),groupId:null});groupId=null;status('参加をキャンセルしました。端末内のデータは変更していません');return;
      }
      localStorage.setItem('duema_pre_share_backup_'+Date.now(),JSON.stringify(snapshot()));
      apply(payload);subscribe(groupId);status('共有グループに接続しました');
    }
    $('shareConnected').classList.remove('hidden');
  }
  async function init(){
    const c=config();if(!c.groupId)return;
    try{await connect();groupId=c.groupId;conflictLocked=!!getConflict();const payload=await loadGroup(groupId);if(!conflictLocked)apply(payload);subscribe(groupId);$('shareConnected')?.classList.remove('hidden');status('共有グループに接続しました');}
    catch(e){status('共有再接続待ち：'+e.message);}
  }
  window.DuemaShare={open(){const c=config();$('shareUrl').value=c.url||'';$('shareKey').value=c.key||'';const conflict=getConflict();$('shareConflictBox')?.classList.toggle('hidden',!conflict);if(conflict)$('shareConflictInfo').textContent='競合検出：'+new Date(conflict.savedAt).toLocaleString()+' / '+conflict.reason;$('shareUseRemote').onclick=()=>resolveConflict('remote');$('shareUseLocal').onclick=()=>resolveConflict('local');$('shareOverlay').classList.add('open');},resolveConflict,getConflict,async configure(){const url=$('shareUrl').value.trim(),key=$('shareKey').value.trim();if(!url||!key){status('URL と anon key を入力してください');return;}const saved={...config(),url,key};saveConfig(saved);try{await connect();if(saved.groupId){groupId=saved.groupId;conflictLocked=!!getConflict();const payload=await loadGroup(groupId);if(!conflictLocked)apply(payload);subscribe(groupId);$('shareConnected')?.classList.remove('hidden');status('既存の共有グループに再接続しました。共有メンバーとの同期を確認できます。');}else{status('Supabase 接続成功。既存の共有グループがない場合のみ作成するか、招待コードで参加してください。');}}catch(e){status('接続エラー：'+e.message);}},create(){start('create').catch(e=>status('エラー：'+e.message));},join(){start('join').catch(e=>status('エラー：'+e.message));},queue};
  init();
})();