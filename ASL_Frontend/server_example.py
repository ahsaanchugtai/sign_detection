import io
from flask import Flask, request, jsonify
from PIL import Image
import numpy as np
import tensorflow as tf
from tensorflow.keras.applications.mobilenet_v2 import preprocess_input

app = Flask(__name__)

# Replace this list with the exact 28 label names used during training,
# in the same order as the training generator class indices.
CLASS_NAMES = [
    'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J',
    'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S', 'T',
    'U', 'V', 'W', 'X', 'Y', 'Z', 'Space', 'Nothing'
]

MODEL_PATH = 'asl_model.h5'

try:
    model = tf.keras.models.load_model(MODEL_PATH)
except Exception as exc:
    raise RuntimeError(f'Could not load model from {MODEL_PATH}: {exc}')


def prepare_image(image_stream):
    image = Image.open(io.BytesIO(image_stream)).convert('RGB')
    image = image.resize((224, 224))
    image_array = np.array(image, dtype=np.float32)
    image_array = preprocess_input(image_array)
    return np.expand_dims(image_array, axis=0)


@app.route('/predict', methods=['POST'])
def predict():
    if 'image' not in request.files:
        return jsonify(error='Missing image file'), 400

    image_bytes = request.files['image'].read()
    if not image_bytes:
        return jsonify(error='Empty image file'), 400

    try:
        x = prepare_image(image_bytes)
        preds = model.predict(x)[0]
        top_index = int(np.argmax(preds))
        confidence = float(preds[top_index] * 100)
        label = CLASS_NAMES[top_index] if top_index < len(CLASS_NAMES) else str(top_index)

        return jsonify(prediction=label, confidence=round(confidence, 2))
    except Exception as exc:
        return jsonify(error=str(exc)), 500


if __name__ == '__main__':
    app.run(host='0.0.0.0', port=5000)
