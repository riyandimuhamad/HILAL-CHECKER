import hashlib
import math
import os

from flask import Flask, jsonify, make_response, render_template, request

import engine
import halaman

# public/ dilayani langsung oleh CDN Vercel; di tempat lain Flask yang melayaninya.
app = Flask(__name__, static_folder='public/static', static_url_path='/static')


def file_version(filename):
    """Penanda versi berkas statis: berubah hanya kalau isinya berubah."""
    try:
        with open(os.path.join(app.static_folder, filename), 'rb') as file:
            return hashlib.sha256(file.read()).hexdigest()[:10]
    except OSError:
        # Di Vercel folder public/ bisa tidak ikut ke server, jadi pakai kode commit-nya.
        return os.environ.get('VERCEL_GIT_COMMIT_SHA', '')[:10] or None


@app.url_defaults
def add_version(endpoint, values):
    if endpoint == 'static' and 'filename' in values:
        values.setdefault('v', file_version(values['filename']))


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


def page(info):
    html = render_template('index.html', hal=info, situs=halaman.SITUS, penting=halaman.upcoming())
    # Daftar bulan mendatang mengikuti tanggal hari ini.
    return cached(make_response(html), 3600)


@app.route('/')
def home():
    return page(halaman.home())


@app.route('/tentang')
def about():
    return page(halaman.about())


@app.route('/riwayat')
def history():
    return page(halaman.history())


@app.route('/<name>')
def month(name):
    index = halaman.find(name)
    if index is None:
        return render_template('404.html'), 404
    return page(halaman.month(index))


@app.route('/robots.txt')
def robots():
    text = f'User-agent: *\nAllow: /\n\nSitemap: {halaman.SITUS}/sitemap.xml\n'
    return cached(app.response_class(text, mimetype='text/plain'), 86400)


@app.route('/sitemap.xml')
def sitemap():
    urls = ''.join(f'  <url><loc>{halaman.SITUS}{path}</loc></url>\n' for path in halaman.sitemap_paths())
    xml = ('<?xml version="1.0" encoding="UTF-8"?>\n'
           f'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n{urls}</urlset>\n')
    return cached(app.response_class(xml, mimetype='application/xml'), 3600)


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
