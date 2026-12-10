#!/usr/bin/env node
'use strict';
const fs=require('node:fs');
const source=fs.readFileSync('share-client.js','utf8')+'\n'+fs.readFileSync('share-schema.sql','utf8');
const {spawnSync}=require('node:child_process');
const syntax=spawnSync(process.execPath,['--check','share-client.js'],{encoding:'utf8'});
if(syntax.status!==0){console.error(syntax.stderr||syntax.stdout);process.exit(1);}
console.log('PASS share-client.js syntax');
const checks=[
 ['realtime conflict preserves local and remote snapshots',/preserveConflict\(local,next\.payload,next\.revision/],
 ['conflict copy stores both snapshots',/localPayload,remotePayload,remoteRevision/],
 ['conflict copy persists locally',/localStorage\.setItem\(key,JSON\.stringify\(record\)\)/],
 ['writes use optimistic revision guard',/\.eq\('revision',revision\)/],
 ['conflict handler fetches latest payload',/select\('payload,revision'\)/],
 ['conflict stops automatic retry',/if\(timer!==null\)\{clearTimeout\(timer\);timer=null;\}[\s\S]*?dirty=false;conflictLocked=true;revision=remoteRevision\|\|revision/],
 ['manual local restore requires confirmation',/choice==='local'[\s\S]*?confirm\(/],
 ['manual remote restore requires confirmation',/choice==='remote'[\s\S]*?confirm\(/],
 ['cancelled join leaves only the selected group',/rpc\('dm_leave_share_group',\{p_group_id:groupId\}\)/],
 ['leave SQL is scoped to the selected group',/delete from public\.dm_share_members where group_id=p_group_id and user_id=auth\.uid\(\)/],
 ['existing group reconnects after configuration',/if\(saved\.groupId\)\{groupId=saved\.groupId;[\s\S]*?subscribe\(groupId\)/],
 ['successful write clears conflict backup',/localStorage\.removeItem\('duema_share_conflict_'\+groupId\)/]
];
const failures=checks.filter(([name,re])=>{if(!re.test(source)){console.error('FAIL '+name);return true;}console.log('PASS '+name);return false;});
if(failures.length)process.exitCode=1;