import math
import os

from flask import Flask, jsonify, make_response, render_template, request

import engine

# public/ dilayani langsung oleh CDN Vercel; di tempat lain Flask yang melayaninya.
app = Flask(__name__, static_folder='public/static', static_url_path='/static')


def cached(response, seconds):
    """Simpan di CDN saja, supaya browser tetap meminta versi terbaru."""
    response.headers['Cache-Control'] = f'public, max-age=0, s-maxage={seconds}'
    return response


@app.errorhandler(engine.TargetError)
def handle_target_error(err):
    return jsonify({'status': 'error', 'error': str(err)}), 400


@app.errorhandler(500)
def handle_server_error(err):
    return jsonify({'status': 'error', 'error': 'Perhitungan gagal di server.'}), 500


@app.route('/')
def home():
    return cached(make_response(render_template('index.html')), 86400)


@app.route('/api/months')
def months():
    return cached(jsonify({'status': 'success', 'data': engine.list_months()}), 600)


@app.route('/api/predict')
def predict():
    target = request.args.get('target', 'auto')
    data = engine.analyse(engine.resolve(target))
    # 'auto' berganti mengikuti tanggal, bulan tertentu hasilnya tetap.
    return cached(jsonify({'status': 'success', 'data': data}), 600 if target == 'auto' else 86400)


@app.route('/api/location')
def predict_location():
    lat = request.args.get('lat', type=float)
    lon = request.args.get('lon', type=float)
    if lat is None or lon is None or not (math.isfinite(lat) and math.isfinite(lon)):
        raise engine.TargetError('Parameter lat dan lon wajib berupa angka.')
    data = engine.analyse_location(lat, lon, request.args.get('target', 'auto'))
    return jsonify({'status': 'success', 'data': data})


if __name__ == '__main__':
    app.run(host='0.0.0.0', port=int(os.environ.get('PORT', 5000)))
