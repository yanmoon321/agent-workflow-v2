// Snapshot the defaults produced by the pinned CLI, never a user's project.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {execFileSync} from 'node:child_process'
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'workflow-defaults-'))
try{
 const root=path.join(dir,'project')
 fs.mkdirSync(root)
 const env={...process.env,HOME:dir,USERPROFILE:dir,APPDATA:dir,LOCALAPPDATA:dir,XDG_CONFIG_HOME:dir,XDG_CACHE_HOME:dir,COMET_DAEMON:'off',COMET_TASK:'',COMET_TELEMETRY_DISABLED:'1'}
 const bin=fileURLToPath(import.meta.resolve('@rpamis/comet/bin/comet.js'))
 execFileSync(process.execPath,[bin,'native','init','--project-root',root,'--json'],{cwd:root,env,windowsHide:true})
 fs.copyFileSync(path.join(root,'.comet/config.yaml'),new URL('../dist/comet-defaults.yaml',import.meta.url))
}finally{fs.rmSync(dir,{recursive:true,force:true,maxRetries:3})}
