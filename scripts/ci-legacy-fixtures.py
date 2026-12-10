"""Synthetic local inputs for archived release regression tests; never fetch receipts."""
import sys,tempfile,subprocess,shutil
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent.parent/'ops'))
import smtp_package
root=smtp_package.ROOT
# The archived GO-A wrapper predates FORM-004 recipient/consent contracts.
# Build its disposable candidate from that exact historical source, never current API.
with tempfile.TemporaryDirectory(prefix='dom-legacy-candidate-') as temporary:
 fixture=Path(temporary).resolve();(fixture/'dist/api').mkdir(parents=True)
 for n in smtp_package.PUBLIC:
  (fixture/'dist'/n).write_bytes(subprocess.check_output(['git','show','52a71bd0c22f4899469d706df9038d8da665bdf9:'+n],cwd=root))
 shutil.copytree(root/'.release-output/smtp-runtime',fixture/'.release-output/smtp-runtime')
 shutil.copy(root/'composer.lock',fixture/'composer.lock')
 raw,_=smtp_package.bundle(fixture,'a'*40)
p=root/'.release-output/form-002/smtp-update.tar.gz';p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(raw)
print('PASS synthetic archived-test fixtures; no production receipts used')
