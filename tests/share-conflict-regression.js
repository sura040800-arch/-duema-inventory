#!/usr/bin/env node
'use strict';
const fs=require('node:fs');
const source=fs.readFileSync('share-client.js','utf8');
const checks=[
 ['realtime conflict preserves local and remote snapshots',/preserveConflict\(local,next\.payload,next\.revision/],
 ['conflict copy stores both snapshots',/localPayload,remotePayload,remoteRevision/],
 ['conflict copy persists locally',/localStorage\.setItem\(key,JSON\.stringify\(record\)\)/],
 ['writes use optimistic revision guard',/\.eq\('revision',revision\)/],
 ['conflict handler fetches latest payload',/select\('payload,revision'\)/],
 ['conflict stops automatic retry',/dirty=false;revision=remoteRevision\|\|revision/]
];
const failures=checks.filter(([name,re])=>{if(!re.test(source)){console.error('FAIL '+name);return true;}console.log('PASS '+name);return false;});
if(failures.length)process.exitCode=1;