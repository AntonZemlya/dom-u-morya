"""Fixed Python 3.6 bootstrap; worker source and request travel only on stdin."""

BOOTSTRAP = """import base64,json,sys
envelope=json.load(sys.stdin)
worker={}
exec(compile(base64.b64decode(envelope['core'],validate=True),'dom-release-core','exec'),worker)
try: result=worker['dispatch'](envelope['request'])
except RuntimeError as error: result={'operation_error':str(error)}
print(json.dumps(result))
"""
