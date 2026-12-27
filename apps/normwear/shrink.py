"""Keeps only the weights that the job needs: python shrink.py all.pth normwear.pt"""
import sys

import torch
from model import NormWear

every = torch.load(sys.argv[1], map_location="cpu", weights_only=True)
torch.save({name: every[name] for name in NormWear().state_dict()}, sys.argv[2])
