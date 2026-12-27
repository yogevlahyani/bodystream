# Build from this folder: docker build apps/normwear
FROM python:3.13-slim AS python
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

FROM python AS weights
# The authors' own release. The checksum makes sure that it stays the file this was tested with.
ADD --checksum=sha256:36d0bca18356ccfc8e8916058bf838f26f1212a646f5780b487ad78581a92561 \
  https://github.com/Mobile-Sensing-and-UbiComp-Laboratory/NormWear/releases/download/v1.0.0-alpha/normwear_pretrain_ckpt.pth all.pth
COPY model.py shrink.py ./
RUN python shrink.py all.pth normwear.pt

FROM python
COPY --from=weights /app/normwear.pt .
COPY model.py windows.py job.py ./
USER nobody
CMD ["python", "job.py"]
