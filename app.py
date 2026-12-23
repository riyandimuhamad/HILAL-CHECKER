import math
import os

from flask import Flask, jsonify, render_template, request

import engine

app = Flask(__name__)


@app.errorhandler(engine.TargetError)
def handle_target_error(err):
    return jsonify({'status': 'error', 'error': str(err)}), 400


@app.errorhandler(500)
def handle_server_error(err):
    return jsonify({'status': 'error', 'error': 'Perhitungan gagal di server.'}), 500


@app.route('/')
def home():
    return render_template('index.html')


@app.route('/api/months')
def months():
    return jsonify({'status': 'success', 'data': engine.list_months()})


@app.route('/api/predict')
def predict():
    index = engine.resolve(request.args.get('target', 'auto'))
    return jsonify({'status': 'success', 'data': engine.analyse(index)})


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
