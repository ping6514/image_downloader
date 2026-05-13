#!/bin/bash
cd "$(dirname "$0")"
pkill -f "streamlit run app.py" 2>/dev/null
sleep 1
python3 -m streamlit run app.py --server.headless=true --server.port=8501 &
sleep 3 && open http://localhost:8501
wait
