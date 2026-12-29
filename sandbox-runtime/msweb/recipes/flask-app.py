"""A small web app with a database. The sandbox runs scripts, not servers:
check it here with the test client, the user starts it with `python app.py`."""
from pathlib import Path

from flask import Flask, redirect, render_template_string, request, url_for
from flask_sqlalchemy import SQLAlchemy

app = Flask(__name__)
app.config['SQLALCHEMY_DATABASE_URI'] = f"sqlite:///{Path(__file__).resolve().parent / 'notes.db'}"
db = SQLAlchemy(app)


class Note(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    text = db.Column(db.String(280), nullable=False)


PAGE = """<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Notes</title>
<style>
  body { margin: 0; background: #eef2f5; color: #17202a; font: 17px/1.5 system-ui, sans-serif; } main { max-width: 640px; margin: 0 auto; padding: 48px 20px; }
  form { display: flex; gap: 8px; } input { flex: 1; padding: 12px 14px; border: 1px solid #b8c4ce; border-radius: 10px; font: inherit; }
  button { padding: 12px 18px; border: 0; border-radius: 10px; background: #125b50; color: #fff; font: inherit; cursor: pointer; }
  li { display: flex; justify-content: space-between; align-items: center; background: #fff; border-radius: 12px; padding: 12px 16px; margin: 10px 0; } ul { padding: 0; } li button { background: none; color: #a33; }
</style></head><body><main><h1>Notes</h1>
<form method="post" action="{{ url_for('add') }}"><input name="text" maxlength="280" required aria-label="New note" placeholder="Write a note"><button>Save</button></form>
<ul>{% for n in notes %}<li>{{ n.text }}<form method="post" action="{{ url_for('delete', note_id=n.id) }}"><button aria-label="Delete">Delete</button></form></li>{% else %}<p>No notes yet.</p>{% endfor %}</ul>
</main></body></html>"""


@app.get('/')
def index():
    return render_template_string(PAGE, notes=db.session.scalars(db.select(Note).order_by(Note.id.desc())))


@app.post('/notes')
def add():
    text = request.form.get('text', '').strip()[:280]
    if text:
        db.session.add(Note(text=text))
        db.session.commit()
    return redirect(url_for('index'))


@app.post('/notes/<int:note_id>/delete')
def delete(note_id):
    db.session.delete(db.get_or_404(Note, note_id))
    db.session.commit()
    return redirect(url_for('index'))


with app.app_context():
    db.create_all()

if __name__ == '__main__':
    import sys
    if '--check' in sys.argv:
        c = app.test_client()
        assert c.post('/notes', data={'text': 'Buy <milk>'}, follow_redirects=True).status_code == 200
        assert b'Buy &lt;milk&gt;' in c.get('/').data
        print('ok')
    else:
        app.run(debug=False, port=5000)
