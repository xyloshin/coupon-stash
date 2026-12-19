"""Repeat both cross-origin checkouts from observed.py with unique stores and codes."""
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import os, subprocess

def variant(part):
    src = Path(f'observed-{part}.cjs').read_text()
    changes = [
        ('for(const [i,[name,kind,wanted,options={}]] of cases.entries()){',
         """for (let rep=0; rep<36; rep++){
           const i=cases.findIndex(row=>row[1]==='cross' && row[2]);
           const [name,kind,wanted,options={}] = cases[i];"""),
        ('catalog.has(submitted)', 'submitted===config.code'),
        ("'SAVE'+(100+i)", "'HANDOFF'+rep"),
        ("'//store'+i+'.example'", "'//rep'+rep+'-store'+i+'.example'"),
        ('results.push({name,mode,', """if (saved.some(([,record])=>record.store!==new URL(origin).hostname))
             throw Error('Wrong store on handoff');
           if (new URL(p.url()).hostname!=='hosted-pay.example' || submits!==1)
             throw Error('Expected one Apply and a redirect');
           results.push({rep,name,mode,"""),
        ("'observed-'+mode", "'repeats-'+mode"),
    ]
    for old,new in changes:
        if src.count(old)!=1: raise ValueError(f'Fixture changed: {part} {old}')
        src=src.replace(old,new)
    path = Path(f'repeat-{part}.cjs')
    path.write_text(src)
    return path

def run(script):
    subprocess.run(['node',str(script),'packaged'],check=True,env={**os.environ,'LEDGER':mode})

if __name__ == '__main__':
    scripts = [variant(part) for part in ('matrix', 'extra')]
    with ThreadPoolExecutor(max_workers=2) as pool:
        for mode in ['coupon', 'other']:
            list(pool.map(run, scripts))
